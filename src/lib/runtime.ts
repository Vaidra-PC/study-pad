// RemNote-facing helpers shared by the widgets.
import type { RNPlugin, RichTextInterface } from '@remnote/plugin-sdk';
import { AllProfiles, normaliseProfiles, Profile, PROFILES, profileFromOS } from './model';
import { DayStats, dayKeyPrefix, localDate, normaliseDay, summaryLine, topicLines } from './stats';

export const KEYS = {
	profiles: 'studypad.profiles', // synced: settings for every device type
	override: 'studypad.profileOverride', // local: force a device type on this device
	day: (date: string) => `studypad.day.${date}`, // local: today's stats on this device
	bindingOpen: 'studypad.bindingOpen', // session: settings popup is capturing buttons
	live: 'studypad.live', // session: live counters for the hint bar
	pending: 'studypad.pendingCard', // session: card on screen, so a re-created widget can finish logging it
	recorded: 'studypad.recorded', // session: recently logged repetitions (no double counting)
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

/** Toggle the review flag on a Rem. Returns the new state. */
export async function toggleFlag(plugin: RNPlugin, remId: string): Promise<boolean | undefined> {
	const tag = await flagTagRem(plugin);
	const rem = await plugin.rem.findOne(remId);
	if (!tag || !rem) return undefined;
	const tags = await rem.getTagRems();
	if (tags.some((t) => t._id === tag._id)) {
		await rem.removeTag(tag._id);
		return false;
	}
	await rem.addTag(tag._id);
	return true;
}

export async function loadDay(plugin: RNPlugin, profile: Profile, date = localDate()): Promise<DayStats> {
	return normaliseDay(await plugin.storage.getLocal(KEYS.day(date)), date, profile);
}

export async function saveDay(plugin: RNPlugin, day: DayStats) {
	await plugin.storage.setLocal(KEYS.day(day.date), day);
}

/**
 * Write (or rewrite) this device's line for the day on the log page:
 *   2026-12-11 · iPad / iPhone (Thu 11 Dec 2026) · 42 cards · 9 forgot (21%) · 12 min · 2 flagged
 *     By topic
 *       Medicine › Foundations › ECG interpretation: 14 cards, 5 forgot (36%)
 *     Forgot
 *       [[card]] …
 *     Flagged for review
 *       [[card]] …
 */
export async function writeDayToLog(plugin: RNPlugin, day: DayStats) {
	if (!(await plugin.settings.getSetting<boolean>(SETTING.logEnabled))) return;
	if (day.reviews === 0 && day.flaggedRemIds.length === 0) return;
	const name = (await plugin.settings.getSetting<string>(SETTING.logName)) || 'Study Pad Log';
	const log = await getOrCreateTopLevel(plugin, name, true);
	if (!log) return;

	const prefix = dayKeyPrefix(day);
	let line: any;
	for (const child of await log.getChildrenRem()) {
		if ((await textOf(plugin, child.text)).startsWith(prefix)) {
			line = child;
			break;
		}
	}
	if (!line) {
		line = await plugin.rem.createRem();
		if (!line) return;
		await line.setParent(log._id, 0); // newest at the top
	} else {
		for (const c of await line.getChildrenRem()) await c.remove();
	}
	await line.setText(await plugin.richText.text(summaryLine(day)).value());

	const addChild = async (parent: any, rt: RichTextInterface, pos: number) => {
		const r = await plugin.rem.createRem();
		if (!r) return undefined;
		await r.setText(rt);
		await r.setParent(parent._id, pos);
		return r;
	};

	let pos = 0;
	const topics = topicLines(day);
	if (topics.length) {
		const h = await addChild(line, await plugin.richText.text('By topic').value(), pos++);
		let i = 0;
		for (const t of topics) await addChild(h, await plugin.richText.text(t).value(), i++);
	}
	const refs = async (title: string, ids: string[]) => {
		const live: string[] = [];
		for (const id of ids) if (await plugin.rem.findOne(id)) live.push(id);
		if (!live.length) return;
		const h = await addChild(line, await plugin.richText.text(`${title} (${live.length})`).value(), pos++);
		let i = 0;
		for (const id of live) await addChild(h, await plugin.richText.rem(id).value(), i++);
	};
	await refs('Forgot', day.forgotRemIds);
	await refs('Flagged for review', day.flaggedRemIds);
}

export function todayKey() {
	return localDate();
}
