// Pure data model for Study Pad. No RemNote imports here, so it can be unit-tested.

export type Profile = 'computer' | 'ios' | 'android';
export const PROFILES: Profile[] = ['computer', 'ios', 'android'];
export const PROFILE_LABEL: Record<Profile, string> = {
	computer: 'Computer',
	ios: 'iPad / iPhone',
	android: 'Android',
};

/** What a controller button can do. 'none' = button switched off. */
export type Action =
	| 'remembered'
	| 'forgot'
	| 'partial'
	| 'easy'
	| 'reveal'
	| 'undo'
	| 'flag'
	| 'skip'
	| 'none';

export const ACTIONS: Action[] = [
	'remembered',
	'forgot',
	'reveal',
	'flag',
	'undo',
	'partial',
	'easy',
	'skip',
	'none',
];

export const ACTION_LABEL: Record<Action, string> = {
	remembered: 'Remembered',
	forgot: 'Forgot',
	partial: 'Partially recalled',
	easy: 'Easily recalled',
	reveal: 'Show answer only',
	undo: 'Undo (previous card)',
	flag: 'Flag for review',
	skip: 'Skip card',
	none: 'Off',
};

/** Ratings use RemNote's QueueInteractionScore numbers. */
export const ACTION_SCORE: Partial<Record<Action, number>> = {
	forgot: 0, // AGAIN
	partial: 0.5, // HARD
	remembered: 1, // GOOD ("Recalled with effort", the "Remembered" button in 2-button mode)
	easy: 1.5, // EASY
	skip: 0.01, // TOO_EARLY
};

export function isRating(a: Action): boolean {
	return ACTION_SCORE[a] !== undefined;
}

/** Standard Gamepad API button indices (W3C "standard" mapping). */
export const BUTTON_NAME: Record<number, string> = {
	0: 'Bottom face button (Xbox A)',
	1: 'Right face button (Xbox B)',
	2: 'Left face button (Xbox X)',
	3: 'Top face button (Xbox Y)',
	4: 'Left shoulder (L / LB)',
	5: 'Right shoulder (R / RB)',
	6: 'Left trigger (L2 / LT)',
	7: 'Right trigger (R2 / RT)',
	8: 'Minus / Select / View',
	9: 'Plus / Start / Menu',
	10: 'Left stick press',
	11: 'Right stick press',
	12: 'D-pad up',
	13: 'D-pad down',
	14: 'D-pad left',
	15: 'D-pad right',
	16: 'Home',
};
export const KNOWN_BUTTONS = Object.keys(BUTTON_NAME).map(Number);

export function buttonName(i: number): string {
	return BUTTON_NAME[i] ?? `Button ${i}`;
}

export interface ProfileSettings {
	enabled: boolean;
	/** button index (as string key) -> action. Missing = off. */
	mapping: Record<string, Action>;
	/** If true, an 'Off' button still flips a hidden card. Default false (Off really means off). */
	offButtonsReveal: boolean;
	/** Ignore ratings for this long after the answer appears, so one double-press can't flip and rate. */
	revealGuardMs: number;
	showHintBar: boolean;
	/** Minutes; 0 = no reminder. */
	sessionGoalMinutes: number;
	/** Short rumble on forgot/flag where the browser supports it (not iPad). */
	rumble: boolean;
	/** Which letters are printed where. Xbox: A bottom, B right. Nintendo: A right, B bottom. */
	layout: Layout;
}

export type Layout = 'xbox' | 'nintendo';

/** Gamepad index of each printed letter, by layout. */
export const LETTER_INDEX: Record<Layout, Record<'A' | 'B' | 'X' | 'Y', number>> = {
	xbox: { A: 0, B: 1, X: 2, Y: 3 },
	nintendo: { A: 1, B: 0, X: 3, Y: 2 },
};

export function defaultMapping(layout: Layout = 'xbox'): Record<string, Action> {
	// A = remembered, B = forgot, Y = flag, Minus = undo. Everything else off.
	const L = LETTER_INDEX[layout];
	return { [L.A]: 'remembered', [L.B]: 'forgot', [L.Y]: 'flag', '8': 'undo' };
}

export function defaultProfileSettings(): ProfileSettings {
	return {
		enabled: true,
		mapping: defaultMapping(),
		offButtonsReveal: false,
		revealGuardMs: 350,
		showHintBar: true,
		sessionGoalMinutes: 10,
		rumble: false,
		layout: 'xbox',
	};
}

export type AllProfiles = Record<Profile, ProfileSettings>;

export function defaultAllProfiles(): AllProfiles {
	return {
		computer: defaultProfileSettings(),
		ios: defaultProfileSettings(),
		android: defaultProfileSettings(),
	};
}

/** Merge stored data with defaults so new fields never come back undefined. */
export function normaliseProfiles(stored: unknown): AllProfiles {
	const out = defaultAllProfiles();
	if (!stored || typeof stored !== 'object') return out;
	for (const p of PROFILES) {
		const s = (stored as any)[p];
		if (!s || typeof s !== 'object') continue;
		const d = out[p];
		out[p] = {
			enabled: typeof s.enabled === 'boolean' ? s.enabled : d.enabled,
			mapping:
				s.mapping && typeof s.mapping === 'object'
					? Object.fromEntries(
							Object.entries(s.mapping).filter(([, v]) => ACTIONS.includes(v as Action))
					  ) as Record<string, Action>
					: d.mapping,
			offButtonsReveal:
				typeof s.offButtonsReveal === 'boolean' ? s.offButtonsReveal : d.offButtonsReveal,
			revealGuardMs: clampNum(s.revealGuardMs, 0, 2000, d.revealGuardMs),
			showHintBar: typeof s.showHintBar === 'boolean' ? s.showHintBar : d.showHintBar,
			sessionGoalMinutes: clampNum(s.sessionGoalMinutes, 0, 240, d.sessionGoalMinutes),
			rumble: typeof s.rumble === 'boolean' ? s.rumble : d.rumble,
			layout: s.layout === 'nintendo' ? 'nintendo' : 'xbox',
		};
	}
	return out;
}

function clampNum(v: unknown, min: number, max: number, fallback: number): number {
	const n = typeof v === 'number' ? v : Number(v);
	if (!Number.isFinite(n)) return fallback;
	return Math.min(max, Math.max(min, n));
}

export function actionFor(settings: ProfileSettings, button: number): Action {
	return settings.mapping[String(button)] ?? 'none';
}

/** Bind a button to an action. Each button holds one action; an action may sit on several buttons. */
export function bind(settings: ProfileSettings, button: number, action: Action): ProfileSettings {
	const mapping = { ...settings.mapping };
	if (action === 'none') delete mapping[String(button)];
	else mapping[String(button)] = action;
	return { ...settings, mapping };
}

export function buttonsFor(settings: ProfileSettings, action: Action): number[] {
	return Object.entries(settings.mapping)
		.filter(([, a]) => a === action)
		.map(([b]) => Number(b))
		.sort((a, b) => a - b);
}

/** Short labels for the on-screen hint bar. */
const SHORT_BUTTON: Record<number, string> = {
	4: 'L',
	5: 'R',
	6: 'L2',
	7: 'R2',
	8: '−',
	9: '+',
	10: 'L3',
	11: 'R3',
	12: '↑',
	13: '↓',
	14: '←',
	15: '→',
	16: 'Home',
};
export function shortButton(i: number, layout: Layout = 'xbox'): string {
	const letters = LETTER_INDEX[layout];
	for (const [letter, idx] of Object.entries(letters)) if (idx === i) return letter;
	return SHORT_BUTTON[i] ?? `#${i}`;
}

export function buttonNameFor(i: number, layout: Layout): string {
	if (i <= 3) {
		const pos = ['Bottom', 'Right', 'Left', 'Top'][i];
		return `${shortButton(i, layout)} (${pos.toLowerCase()} face button)`;
	}
	return buttonName(i);
}

export function hintText(settings: ProfileSettings): string {
	const order: Action[] = ['remembered', 'forgot', 'partial', 'easy', 'reveal', 'flag', 'undo', 'skip'];
	const parts: string[] = [];
	for (const a of order) {
		const bs = buttonsFor(settings, a);
		if (bs.length) parts.push(`${bs.map((b) => shortButton(b, settings.layout)).join('/')} ${ACTION_LABEL[a]}`);
	}
	return parts.join('  ·  ');
}

export function profileFromOS(os: string | undefined): Profile {
	if (os === 'ios') return 'ios';
	if (os === 'android') return 'android';
	return 'computer';
}

// ---------- Decision logic for one button press ----------

export interface QueueState {
	answerShown: boolean;
	/** ms since the answer appeared (Infinity if unknown). */
	msSinceReveal: number;
	lookback: boolean;
	/** A non-card slide (e.g. a "choose more cards" screen). */
	nonCardSlide: boolean;
}

export type Effect =
	| { kind: 'ignore'; reason: string }
	| { kind: 'reveal' }
	| { kind: 'rate'; action: Action; score: number }
	| { kind: 'undo' }
	| { kind: 'flag' };

export function decide(settings: ProfileSettings, button: number, q: QueueState): Effect {
	if (!settings.enabled) return { kind: 'ignore', reason: 'disabled on this device' };
	const action = actionFor(settings, button);

	if (action === 'undo') return { kind: 'undo' };
	if (action === 'flag') return q.nonCardSlide ? { kind: 'ignore', reason: 'no card' } : { kind: 'flag' };

	if (action === 'none') {
		if (settings.offButtonsReveal && !q.answerShown && !q.lookback && !q.nonCardSlide) return { kind: 'reveal' };
		return { kind: 'ignore', reason: 'button off' };
	}

	// reveal or a rating
	if (q.nonCardSlide) {
		// On RemNote's in-between screens, "remembered" continues; nothing else does.
		if (action === 'remembered') return { kind: 'rate', action, score: ACTION_SCORE.remembered! };
		return { kind: 'ignore', reason: 'non-card screen' };
	}
	if (!q.answerShown) {
		if (q.lookback) return { kind: 'ignore', reason: 'lookback' };
		return { kind: 'reveal' };
	}
	if (action === 'reveal') return { kind: 'ignore', reason: 'already shown' };
	if (q.msSinceReveal < settings.revealGuardMs) return { kind: 'ignore', reason: 'guard' };
	return { kind: 'rate', action, score: ACTION_SCORE[action]! };
}

/** Map a RemNote repetition score back to our action names (for logging taps and controller alike). */
export function scoreToAction(score: number): Action | undefined {
	if (score === 0) return 'forgot';
	if (score === 0.5) return 'partial';
	if (score === 1) return 'remembered';
	if (score === 1.5) return 'easy';
	if (Math.abs(score - 0.01) < 1e-9) return 'skip';
	return undefined;
}
