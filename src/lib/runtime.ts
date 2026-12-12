// RemNote-facing helpers shared by the widgets.
import type { RNPlugin, RichTextInterface } from '@remnote/plugin-sdk';
import { AllProfiles, normaliseProfiles, Profile, PROFILES, profileFromOS } from './model';
import { DayStats, localDate, normaliseDay, summaryLine, topicLine } from './stats';

export const KEYS = {
	profiles: 'studypad.profiles', // synced: settings for every device type
	override: 'studypad.profileOverride', // local: force a device type on this device
	day: (date: string) => `studypad.day.${date}`, // local: today's stats on this device
	bindingOpen: 'studypad.bindingOpen', // session: settings popup is capturing buttons
	live: 'studypad.live', // session: live counters for the hint bar
	pending: 'studypad.pendingCard', // session: card on screen, so a re-created widget can finish logging it
	recorded: 'studypad.recorded', // session: recently logged repetitions (no double counting)
	logRows: (date: string) => `studypad.logRows.${date}`, // local: the log Rems Study Pad created that day
};

export const MSG = {
	settingsChanged: 'studypad.settingsChanged',
	live: 'studypad.live',
	writeLogNow: 'studypad.writeLogNow',
};

export const SETTING = {
	logEnabled: 'studypad-log-enabled',
	logName: 'studypad-log-name',
	tagName: 'studypad-flag-tag',
	debug: 'studypad-debug',
};

export async function loadProfiles(plugin: RNPlugin): Promise<AllProfiles> {
	return normaliseProfiles(await plugin.storage.getSynced(KEYS.profiles));
}

export async function saveProfiles(plugin: RNPlugin, all: AllProfiles) {
	await plugin.storage.setSynced(KEYS.profiles, all);
	await plugin.messaging.broadcast({ type: MSG.settingsChanged });
}

export async function detectedProfile(plugin: RNPlugin): Promise<Profile> {
	try {
		return profileFromOS(await plugin.app.getOperatingSystem());
	} catch {
		return 'computer';
	}
}

/** The device type in use: the local override if set, otherwise detected from the OS. */
export async function activeProfile(plugin: RNPlugin): Promise<Profile> {
	const o = await plugin.storage.getLocal<string>(KEYS.override);
	if (o && (PROFILES as string[]).includes(o)) return o as Profile;
	return detectedProfile(plugin);
}

export async function debug(plugin: RNPlugin, ...args: unknown[]) {
	try {
		if (await plugin.settings.getSetting<boolean>(SETTING.debug)) console.log('[Study Pad]', ...args);
	} catch {
		/* settings not ready */
	}
}

async function textOf(plugin: RNPlugin, rt: RichTextInterface | undefined): Promise<string> {
	if (!rt) return '';
	try {
		return (await plugin.richText.toString(rt)).trim();
	} catch {
		return '';
	}
}

/** Names of a Rem's ancestors, root first (not including the Rem itself). */
export async function ancestorNames(plugin: RNPlugin, remId: string, maxDepth = 10): Promise<string[]> {
	const names: string[] = [];
	let rem = await plugin.rem.findOne(remId);
	let depth = 0;
	while (rem && depth < maxDepth) {
		const parent = await rem.getParentRem();
		if (!parent) break;
		names.unshift(await textOf(plugin, parent.text));
		rem = parent;
		depth++;
	}
	return names;
}

/** Find a top-level Rem by exact name, creating it if missing. */
export async function getOrCreateTopLevel(plugin: RNPlugin, name: string, asDocument: boolean) {
	const rt = await plugin.richText.text(name).value();
	let rem = await plugin.rem.findByName(rt, null);
	if (!rem) {
		rem = await plugin.rem.createRem();
		if (!rem) return undefined;
		await rem.setText(rt);
		await rem.setParent(null);
		if (asDocument) await rem.setIsDocument(true);
	}
	return rem;
}

export async function flagTagRem(plugin: RNPlugin) {
	const name = (await plugin.settings.getSetting<string>(SETTING.tagName)) || 'Review with Claude';
	return getOrCreateTopLevel(plugin, name, false);
}

export async function isFlagged(plugin: RNPlugin, remId: string): Promise<boolean | undefined> {
	const tag = await flagTagRem(plugin);
	const rem = await findRem(plugin, remId);
	if (!tag || !rem) return undefined;
	return (await rem.getTagRems()).some((t) => t._id === tag._id);
}

/** Add or remove the review flag (a tag; no Rem is deleted). Returns the new state. */
export async function setFlagged(plugin: RNPlugin, remId: string, on: boolean): Promise<boolean | undefined> {
	const tag = await flagTagRem(plugin);
	const rem = await findRem(plugin, remId);
	if (!tag || !rem) return undefined;
	const has = (await rem.getTagRems()).some((t) => t._id === tag._id);
	if (on && !has) await rem.addTag(tag._id);
	if (!on && has) await rem.removeTag(tag._id);
	return on;
}

export async function loadDay(plugin: RNPlugin, profile: Profile, date = localDate()): Promise<DayStats> {
	return normaliseDay(await plugin.storage.getLocal(KEYS.day(date)), date, profile);
}

export async function saveDay(plugin: RNPlugin, day: DayStats) {
	await plugin.storage.setLocal(KEYS.day(day.date), day);
}

/**
 * Rows Study Pad has created in the log for one day on this device. The log
 * only ever updates the Rems listed here and never deletes anything, so notes
 * the user adds under (or between) its rows are left alone.
 */
export interface LogRows {
	line?: string;
	topics?: string;
	forgot?: string;
	flagged?: string;
	topicRows: Record<string, string>; // topic name -> row Rem id
	forgotRows: Record<string, string>; // card Rem id -> row Rem id
	flaggedRows: Record<string, string>; // card Rem id -> row Rem id
	flaggedState: Record<string, boolean>; // card Rem id -> flag shown as active
}

export function normaliseLogRows(raw: unknown): LogRows {
	const r = (raw && typeof raw === 'object' ? raw : {}) as any;
	const map = (v: unknown) => (v && typeof v === 'object' ? { ...(v as Record<string, any>) } : {});
	const id = (v: unknown) => (typeof v === 'string' && v ? v : undefined);
	return {
		line: id(r.line),
		topics: id(r.topics),
		forgot: id(r.forgot),
		flagged: id(r.flagged),
		topicRows: map(r.topicRows),
		forgotRows: map(r.forgotRows),
		flaggedRows: map(r.flaggedRows),
		flaggedState: map(r.flaggedState),
	};
}

async function findRem(plugin: RNPlugin, id: string | undefined) {
	if (!id) return undefined;
	try {
		return (await plugin.rem.findOne(id)) ?? undefined;
	} catch {
		return undefined;
	}
}

// One write at a time, so overlapping saves can't create duplicate rows.
let logQueue: Promise<void> = Promise.resolve();

/**
 * Write or update this device's line for the day on the log page:
 *   2026-12-11 · iPad / iPhone (Thu 11 Dec 2026) · 42 cards · 9 forgot (21%) · 12 min · 2 flagged
 *     By topic
 *       Medicine › Foundations › ECG interpretation: 14 cards, 5 forgot (36%)
 *     Forgot (n)
 *       [[card]] …
 *     Flagged for review (n)
 *       [[card]] …   (a flag removed later stays listed, marked "flag removed")
 */
export function writeDayToLog(plugin: RNPlugin, day: DayStats): Promise<void> {
	const run = logQueue.then(() => writeDayToLogNow(plugin, day));
	logQueue = run.catch(() => undefined);
	return run;
}

async function writeDayToLogNow(plugin: RNPlugin, day: DayStats) {
	if (!(await plugin.settings.getSetting<boolean>(SETTING.logEnabled))) return;
	if (day.reviews === 0 && day.flaggedRemIds.length === 0) return;
	const name = (await plugin.settings.getSetting<string>(SETTING.logName)) || 'Study Pad Log';
	const log = await getOrCreateTopLevel(plugin, name, true);
	if (!log) return;

	const key = KEYS.logRows(day.date);
	const rows = normaliseLogRows(await plugin.storage.getLocal(key));
	const save = () => plugin.storage.setLocal(key, rows);

	/** Update a row we created (only if its text changed), or create it under `parent`. */
	const upsert = async (id: string | undefined, parent: any, rt: RichTextInterface, plain: string | undefined, pos?: number) => {
		const existing = await findRem(plugin, id);
		if (existing) {
			if (plain === undefined || (await textOf(plugin, existing.text)) !== plain) await existing.setText(rt);
			return existing;
		}
		const r = await plugin.rem.createRem();
		if (!r) return undefined;
		await r.setText(rt);
		await r.setParent(parent._id, pos ?? (await parent.getChildrenRem()).length);
		return r;
	};
	const text = async (s: string) => plugin.richText.text(s).value();

	// The day's line: newest at the top of the log.
	const summary = summaryLine(day);
	const line = await upsert(rows.line, log, await text(summary), summary, 0);
	if (!line) return;
	rows.line = line._id;
	await save();

	// Section headings keep their order (topics, forgot, flagged) even if one appears later.
	const order: (keyof Pick<LogRows, 'topics' | 'forgot' | 'flagged'>)[] = ['topics', 'forgot', 'flagged'];
	const section = async (which: 'topics' | 'forgot' | 'flagged', title: string) => {
		let pos: number | undefined;
		if (!(await findRem(plugin, rows[which]))) {
			const children = await line.getChildrenRem();
			const before = order.slice(0, order.indexOf(which)).map((k) => rows[k]).filter(Boolean);
			const idx = children.reduce((m: number, c: any, i: number) => (before.includes(c._id) ? i : m), -1);
			pos = idx + 1;
		}
		const h = await upsert(rows[which], line, await text(title), title, pos);
		if (h) rows[which] = h._id;
		return h;
	};

	// By topic: one row per topic, updated in place.
	const topics = Object.entries(day.topics);
	if (topics.length) {
		const h = await section('topics', 'By topic');
		if (h) {
			for (const [topic, t] of topics) {
				const s = topicLine(topic, t);
				const r = await upsert(rows.topicRows[topic], h, await text(s), s);
				if (r) rows.topicRows[topic] = r._id;
			}
		}
	}

	// Forgot: one reference row per card, written once.
	const forgot: string[] = [];
	for (const id of day.forgotRemIds) if (await findRem(plugin, id)) forgot.push(id);
	if (forgot.length) {
		const h = await section('forgot', `Forgot (${forgot.length})`);
		if (h) {
			for (const id of forgot) {
				if (await findRem(plugin, rows.forgotRows[id])) continue;
				const r = await upsert(undefined, h, await plugin.richText.rem(id).value(), undefined);
				if (r) rows.forgotRows[id] = r._id;
			}
		}
	}

	// Flagged: reference rows; a flag removed later is marked, not deleted.
	const flagged = new Set(day.flaggedRemIds);
	const shown: string[] = [];
	for (const id of [...day.flaggedRemIds, ...day.unflaggedRemIds.filter((x) => rows.flaggedRows[x])]) {
		if (!shown.includes(id) && (await findRem(plugin, id))) shown.push(id);
	}
	if (shown.length) {
		const h = await section('flagged', `Flagged for review (${day.flaggedRemIds.length})`);
		if (h) {
			for (const id of shown) {
				const active = flagged.has(id);
				const row = await findRem(plugin, rows.flaggedRows[id]);
				if (row && rows.flaggedState[id] === active) continue;
				const rt = active
					? await plugin.richText.rem(id).value()
					: await plugin.richText.rem(id).text(' (flag removed)').value();
				const r = await upsert(row?._id, h, rt, undefined);
				if (r) {
					rows.flaggedRows[id] = r._id;
					rows.flaggedState[id] = active;
				}
			}
		}
	}
	await save();
}

export function todayKey() {
	return localDate();
}
