import assert from 'assert';
import {
	bind,
	buttonsFor,
	decide,
	defaultMapping,
	defaultProfileSettings,
	hintText,
	normaliseProfiles,
	profileFromOS,
	scoreToAction,
	shortButton,
} from '../src/lib/model';
import { emptyDay, recordFlag, recordRating, summaryLine, topicFromPath, topicLines, MAX_LISTED } from '../src/lib/stats';

let passed = 0;
const t = (name: string, fn: () => void) => {
	fn();
	passed++;
	console.log('ok -', name);
};

const s = defaultProfileSettings();
const hidden = { answerShown: false, msSinceReveal: Infinity, lookback: false, nonCardSlide: false };
const shown = { answerShown: true, msSinceReveal: 1000, lookback: false, nonCardSlide: false };

t('defaults: A remembered, B forgot, Y flag, minus undo (Xbox)', () => {
	assert.deepStrictEqual(defaultMapping(), { '0': 'remembered', '1': 'forgot', '3': 'flag', '8': 'undo' });
});
t('defaults: Nintendo layout swaps A/B and X/Y', () => {
	assert.deepStrictEqual(defaultMapping('nintendo'), { '1': 'remembered', '0': 'forgot', '2': 'flag', '8': 'undo' });
});
t('hidden card: A or B reveals', () => {
	assert.deepStrictEqual(decide(s, 0, hidden), { kind: 'reveal' });
	assert.deepStrictEqual(decide(s, 1, hidden), { kind: 'reveal' });
});
t('hidden card: Off button does nothing by default', () => {
	assert.strictEqual(decide(s, 5, hidden).kind, 'ignore');
});
t('hidden card: Off button reveals if that option is on', () => {
	assert.strictEqual(decide({ ...s, offButtonsReveal: true }, 5, hidden).kind, 'reveal');
});
t('shown: A rates Good (remembered), B rates Again (forgot)', () => {
	assert.deepStrictEqual(decide(s, 0, shown), { kind: 'rate', action: 'remembered', score: 1 });
	assert.deepStrictEqual(decide(s, 1, shown), { kind: 'rate', action: 'forgot', score: 0 });
});
t('reveal guard blocks an instant second press', () => {
	assert.strictEqual(decide(s, 0, { ...shown, msSinceReveal: 100 }).kind, 'ignore');
	assert.strictEqual(decide(s, 0, { ...shown, msSinceReveal: 400 }).kind, 'rate');
});
t('Off buttons never rate', () => {
	for (const b of [2, 4, 5, 6, 7, 9, 12, 13, 14, 15]) assert.strictEqual(decide(s, b, shown).kind, 'ignore');
});
t('undo and flag work in any state; flag not on non-card screens', () => {
	assert.strictEqual(decide(s, 8, hidden).kind, 'undo');
	assert.strictEqual(decide(s, 3, shown).kind, 'flag');
	assert.strictEqual(decide(s, 3, { ...hidden, nonCardSlide: true }).kind, 'ignore');
});
t('lookback: no reveal', () => {
	assert.strictEqual(decide(s, 0, { ...hidden, lookback: true }).kind, 'ignore');
});
t('non-card screen: only remembered continues', () => {
	assert.strictEqual(decide(s, 0, { ...hidden, nonCardSlide: true }).kind, 'rate');
	assert.strictEqual(decide(s, 1, { ...hidden, nonCardSlide: true }).kind, 'ignore');
});
t('disabled profile ignores everything', () => {
	assert.strictEqual(decide({ ...s, enabled: false }, 0, shown).kind, 'ignore');
});
t('bind replaces and Off removes', () => {
	let x = bind(s, 5, 'forgot');
	assert.deepStrictEqual(buttonsFor(x, 'forgot'), [1, 5]);
	x = bind(x, 5, 'none');
	assert.deepStrictEqual(buttonsFor(x, 'forgot'), [1]);
});
t('hint text names buttons by printed letter', () => {
	assert.strictEqual(hintText(s), 'A Remembered  ·  B Forgot  ·  Y Flag for review  ·  − Undo (previous card)');
	assert.strictEqual(shortButton(1, 'nintendo'), 'A');
});
t('normalise fills missing fields and drops junk', () => {
	const n = normaliseProfiles({ ios: { mapping: { '0': 'remembered', '1': 'explode' }, revealGuardMs: 99999 } });
	assert.deepStrictEqual(n.ios.mapping, { '0': 'remembered' });
	assert.strictEqual(n.ios.revealGuardMs, 2000);
	assert.strictEqual(n.android.enabled, true);
	assert.deepStrictEqual(normaliseProfiles(null).computer.mapping, defaultMapping());
});
t('OS to profile', () => {
	assert.strictEqual(profileFromOS('ios'), 'ios');
	assert.strictEqual(profileFromOS('android'), 'android');
	assert.strictEqual(profileFromOS('windows'), 'computer');
	assert.strictEqual(profileFromOS(undefined), 'computer');
});
t('score mapping', () => {
	assert.strictEqual(scoreToAction(0), 'forgot');
	assert.strictEqual(scoreToAction(1), 'remembered');
	assert.strictEqual(scoreToAction(0.01), 'skip');
	assert.strictEqual(scoreToAction(3), undefined);
});
t('topic from path', () => {
	assert.strictEqual(
		topicFromPath(['Medicine', 'Cardiovascular', 'Hypertension', 'Core cards']),
		'Medicine › Cardiovascular › Hypertension'
	);
	assert.strictEqual(
		topicFromPath(['Medicine', 'Foundations', 'ECG interpretation', 'Explainer']),
		'Medicine › Foundations › ECG interpretation'
	);
	assert.strictEqual(topicFromPath(['Sanskrit–Gītā', 'Day 01']), 'Sanskrit–Gītā › Day 01');
	assert.strictEqual(topicFromPath([]), undefined);
});
t('stats: counting, topics, caps, skips', () => {
	let d = emptyDay('2026-12-11', 'ios');
	d = recordRating(d, 'remembered', 'r1', 'Medicine › Foundations › ECG interpretation', 5000);
	d = recordRating(d, 'forgot', 'r2', 'Medicine › Foundations › ECG interpretation', 999_999);
	d = recordRating(d, 'forgot', 'r2', 'Medicine › Cardiovascular › Hypertension', 3000);
	d = recordRating(d, 'skip', 'r3', 'Medicine › Cardiovascular › Hypertension', 1000);
	assert.strictEqual(d.reviews, 3);
	assert.strictEqual(d.counts.forgot, 2);
	assert.deepStrictEqual(d.forgotRemIds, ['r2']);
	assert.strictEqual(d.activeMs, 5000 + 60_000 + 3000 + 1000);
	assert.strictEqual(d.topics['Medicine › Foundations › ECG interpretation'].forgot, 1);
	for (let i = 0; i < 100; i++) d = recordRating(d, 'forgot', 'x' + i, undefined, 1);
	assert.strictEqual(d.forgotRemIds.length, MAX_LISTED);
	d = recordFlag(d, 'r9', true);
	d = recordFlag(d, 'r9', true);
	assert.deepStrictEqual(d.flaggedRemIds, ['r9']);
	d = recordFlag(d, 'r9', false);
	assert.deepStrictEqual(d.flaggedRemIds, []);
});
t('summary line and topic lines', () => {
	let d = emptyDay('2026-12-11', 'ios');
	d = recordRating(d, 'remembered', 'a', 'T1', 30_000);
	d = recordRating(d, 'forgot', 'b', 'T1', 30_000);
	d = recordRating(d, 'remembered', 'c', 'T2', 30_000);
	d = recordFlag(d, 'b', true);
	assert.strictEqual(
		summaryLine(d),
		'2026-12-11 · iPad / iPhone (Fri 11 Dec 2026) · 3 cards · 1 forgot (33%) · 2 min · 1 flagged'
	);
	assert.deepStrictEqual(topicLines(d), ['T1: 2 cards, 1 forgot (50%)', 'T2: 1 card, 0 forgot (0%)']);
});

console.log(`\n${passed} tests passed`);
