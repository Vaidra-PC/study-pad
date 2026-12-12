// Daily study statistics, kept per device and written to a RemNote log page
// so the weekly check-in can see what was practised and what was forgotten.

import { Action, Profile, PROFILE_LABEL } from './model';

export interface TopicStats {
	reviews: number;
	forgot: number;
}

export interface DayStats {
	date: string; // YYYY-MM-DD, local time
	profile: Profile;
	reviews: number;
	counts: Partial<Record<Action, number>>;
	activeMs: number;
	sessions: number;
	topics: Record<string, TopicStats>;
	forgotRemIds: string[];
	flaggedRemIds: string[];
	unflaggedRemIds: string[];
}

export const MAX_LISTED = 40;
/** Time on one card counts as active study only up to this cap (idle protection). */
export const ACTIVE_CAP_MS = 60_000;

export function localDate(d: Date = new Date()): string {
	const y = d.getFullYear();
	const m = String(d.getMonth() + 1).padStart(2, '0');
	const day = String(d.getDate()).padStart(2, '0');
	return `${y}-${m}-${day}`;
}

export function emptyDay(date: string, profile: Profile): DayStats {
	return {
		date,
		profile,
		reviews: 0,
		counts: {},
		activeMs: 0,
		sessions: 0,
		topics: {},
		forgotRemIds: [],
		flaggedRemIds: [],
		unflaggedRemIds: [],
	};
}

export function normaliseDay(raw: unknown, date: string, profile: Profile): DayStats {
	const d = emptyDay(date, profile);
	if (!raw || typeof raw !== 'object') return d;
	const r = raw as any;
	if (r.date !== date) return d;
	return {
		...d,
		reviews: num(r.reviews),
		counts: typeof r.counts === 'object' && r.counts ? r.counts : {},
		activeMs: num(r.activeMs),
		sessions: num(r.sessions),
		topics: typeof r.topics === 'object' && r.topics ? r.topics : {},
		forgotRemIds: arr(r.forgotRemIds),
		flaggedRemIds: arr(r.flaggedRemIds),
		unflaggedRemIds: arr(r.unflaggedRemIds),
	};
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const arr = (v: unknown) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []);

function addUnique(list: string[], id: string): string[] {
	if (list.includes(id)) return list;
	return list.length >= MAX_LISTED ? list : [...list, id];
}

export function recordRating(
	day: DayStats,
	action: Action,
	remId: string | undefined,
	topic: string | undefined,
	msOnCard: number
): DayStats {
	const counts = { ...day.counts, [action]: (day.counts[action] ?? 0) + 1 };
	const isReview = action !== 'skip';
	const topics = { ...day.topics };
	if (topic && isReview) {
		const t = topics[topic] ?? { reviews: 0, forgot: 0 };
		topics[topic] = { reviews: t.reviews + 1, forgot: t.forgot + (action === 'forgot' ? 1 : 0) };
	}
	return {
		...day,
		reviews: day.reviews + (isReview ? 1 : 0),
		counts,
		activeMs: day.activeMs + Math.max(0, Math.min(ACTIVE_CAP_MS, msOnCard)),
		topics,
		forgotRemIds: action === 'forgot' && remId ? addUnique(day.forgotRemIds, remId) : day.forgotRemIds,
	};
}

export function recordFlag(day: DayStats, remId: string, flagged: boolean): DayStats {
	if (flagged) {
		return {
			...day,
			flaggedRemIds: addUnique(day.flaggedRemIds, remId),
			unflaggedRemIds: day.unflaggedRemIds.filter((x) => x !== remId),
		};
	}
	return {
		...day,
		flaggedRemIds: day.flaggedRemIds.filter((x) => x !== remId),
		unflaggedRemIds: addUnique(day.unflaggedRemIds, remId),
	};
}

export const cards = (n: number) => `${n} card${n === 1 ? '' : 's'}`;

export function pct(part: number, whole: number): string {
	if (!whole) return '0%';
	return `${Math.round((part / whole) * 100)}%`;
}

export function minutes(ms: number): string {
	const m = Math.round(ms / 60000);
	return m < 1 ? 'under 1 min' : `${m} min`;
}

const WEEKDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function prettyDate(iso: string): string {
	const [y, m, d] = iso.split('-').map(Number);
	const dt = new Date(y, m - 1, d);
	return `${WEEKDAY[dt.getDay()]} ${d} ${MONTH[m - 1]} ${y}`;
}

/** The heading line for one device's day. Starts with the ISO date + device so it can be found again. */
export function dayKeyPrefix(day: Pick<DayStats, 'date' | 'profile'>): string {
	return `${day.date} · ${PROFILE_LABEL[day.profile]}`;
}

export function summaryLine(day: DayStats): string {
	const forgot = day.counts.forgot ?? 0;
	const parts = [
		`${dayKeyPrefix(day)} (${prettyDate(day.date)})`,
		cards(day.reviews),
		`${forgot} forgot (${pct(forgot, day.reviews)})`,
		minutes(day.activeMs),
	];
	if (day.flaggedRemIds.length) parts.push(`${day.flaggedRemIds.length} flagged`);
	return parts.join(' · ');
}

export function topicLines(day: DayStats): string[] {
	return Object.entries(day.topics)
		.sort(([, a], [, b]) => b.forgot / Math.max(1, b.reviews) - a.forgot / Math.max(1, a.reviews) || b.reviews - a.reviews)
		.map(([name, t]) => topicLine(name, t));
}

export function topicLine(name: string, t: TopicStats): string {
	return `${name}: ${cards(t.reviews)}, ${t.forgot} forgot (${pct(t.forgot, t.reviews)})`;
}

/** Topic label from a card's ancestor names (root first), e.g. "Medicine › Cardiovascular › Hypertension". */
const SECTION_NAMES = new Set(
	['core cards', 'clinician cards', 'advanced cards', 'case cards', 'explainer', 'reference notes'].map((s) => s)
);
export function topicFromPath(path: string[]): string | undefined {
	const cleaned = path.map((s) => s.replace(/\*\*/g, '').trim()).filter(Boolean);
	if (!cleaned.length) return undefined;
	const cut = cleaned.findIndex((s) => SECTION_NAMES.has(s.toLowerCase()));
	const upTo = cut === -1 ? cleaned : cleaned.slice(0, cut);
	return upTo.slice(0, 3).join(' › ') || cleaned[0];
}
