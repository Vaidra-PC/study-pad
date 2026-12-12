// Checks the daily log against an in-memory fake of RemNote:
// it never deletes a Rem, updates its own rows in place, and leaves the user's notes alone.
import assert from 'assert';
import { writeDayToLog, normaliseLogRows, KEYS } from '../src/lib/runtime';
import { emptyDay, recordFlag, recordRating, DayStats } from '../src/lib/stats';

type RT = any[];
interface FakeRem {
	_id: string;
	text: RT;
	parent: string | null;
	children: string[];
	tags: string[];
}

function fakePlugin() {
	const rems = new Map<string, FakeRem>();
	const local = new Map<string, unknown>();
	let n = 0;
	let removeCalls = 0;
	const str = (rt: RT) => rt.map((x) => (typeof x === 'string' ? x : x.i === 'q' ? `[[${x._id}]]` : '')).join('');

	const wrap = (r: FakeRem): any => ({
		_id: r._id,
		get text() {
			return r.text;
		},
		setText: async (rt: RT) => {
			r.text = rt;
		},
		setParent: async (parentId: string | null, pos?: number) => {
			if (r.parent) {
				const old = rems.get(r.parent)!;
				old.children = old.children.filter((c) => c !== r._id);
			}
			r.parent = parentId;
			if (parentId) {
				const p = rems.get(parentId)!;
				const at = pos === undefined ? p.children.length : Math.min(pos, p.children.length);
				p.children.splice(at, 0, r._id);
			}
		},
		setIsDocument: async () => {},
		getChildrenRem: async () => r.children.map((c) => wrap(rems.get(c)!)),
		getTagRems: async () => r.tags.map((t) => wrap(rems.get(t)!)),
		addTag: async (t: string) => void r.tags.push(t),
		removeTag: async (t: string) => void (r.tags = r.tags.filter((x) => x !== t)),
		remove: async () => {
			removeCalls++;
			throw new Error('remove() must never be called');
		},
	});

	const create = (text: RT = [], parent: string | null = null) => {
		const r: FakeRem = { _id: `r${++n}`, text, parent: null, children: [], tags: [] };
		rems.set(r._id, r);
		if (parent) wrap(r).setParent(parent);
		return r;
	};

	const builder = (parts: RT = []): any => ({
		text: (s: string) => builder([...parts, s]),
		rem: (id: string) => builder([...parts, { i: 'q', _id: id }]),
		value: async () => parts,
	});

	const plugin: any = {
		settings: {
			getSetting: async (id: string) => (id.endsWith('log-enabled') ? true : undefined),
		},
		storage: {
			getLocal: async (k: string) => local.get(k),
			setLocal: async (k: string, v: unknown) => void local.set(k, JSON.parse(JSON.stringify(v))),
		},
		richText: {
			text: (s: string) => builder([s]),
			rem: (id: string) => builder([{ i: 'q', _id: id }]),
			toString: async (rt: RT) => str(rt),
		},
		rem: {
			createRem: async () => wrap(create()),
			findOne: async (id: string) => (rems.has(id) ? wrap(rems.get(id)!) : undefined),
			findByName: async (rt: RT) => {
				const name = str(rt);
				for (const r of rems.values()) if (r.parent === null && str(r.text) === name) return wrap(r);
				return undefined;
			},
		},
	};
	return { plugin, rems, create, str, local, removeCalls: () => removeCalls };
}

let passed = 0;
const t = async (name: string, fn: () => Promise<void>) => {
	await fn();
	passed++;
	console.log('ok -', name);
};

(async () => {
	await t('log keeps user notes, updates in place, never deletes', async () => {
		const f = fakePlugin();
		const cardA = f.create(['Card A']);
		const cardB = f.create(['Card B']);

		let d: DayStats = emptyDay('2026-12-12', 'computer');
		d = recordRating(d, 'remembered', cardA._id, 'Topic 1', 10_000);
		d = recordRating(d, 'forgot', cardB._id, 'Topic 1', 10_000);
		await writeDayToLog(f.plugin, d);

		const log = [...f.rems.values()].find((r) => f.str(r.text) === 'Study Pad Log')!;
		assert.ok(log, 'log page created');
		assert.strictEqual(log.children.length, 1);
		const line = f.rems.get(log.children[0])!;
		assert.match(f.str(line.text), /2 cards · 1 forgot/);

		// The user adds their own notes: under the day's line, and under a section.
		const note = f.create(['My note about today'], line._id);
		const topicsHeading = f.rems.get(line.children[0])!;
		const note2 = f.create(['Note inside By topic'], topicsHeading._id);

		// More study, then a flag, then the flag removed.
		d = recordRating(d, 'forgot', cardA._id, 'Topic 2', 10_000);
		d = recordFlag(d, cardB._id, true);
		await writeDayToLog(f.plugin, d);
		d = recordFlag(d, cardB._id, false);
		await writeDayToLog(f.plugin, d);

		assert.strictEqual(f.removeCalls(), 0, 'nothing deleted');
		assert.ok(f.rems.get(note._id)!.parent === line._id, 'user note kept under the line');
		assert.ok(f.rems.get(note2._id)!.parent === topicsHeading._id, 'user note kept under By topic');
		assert.strictEqual(log.children.length, 1, 'still one line for the day');
		assert.strictEqual(log.children[0], line._id, 'same line Rem, updated in place');
		assert.match(f.str(line.text), /3 cards · 2 forgot/);

		const texts = (id: string) => f.rems.get(id)!.children.map((c) => f.str(f.rems.get(c)!.text));
		const sections = texts(line._id);
		assert.deepStrictEqual(sections, ['By topic', 'Forgot (2)', 'Flagged for review (0)', 'My note about today']);
		assert.deepStrictEqual(texts(topicsHeading._id), [
			'Topic 1: 2 cards, 1 forgot (50%)',
			'Note inside By topic',
			'Topic 2: 1 card, 1 forgot (100%)',
		]);
		const flaggedHeading = line.children.find((c) => f.str(f.rems.get(c)!.text).startsWith('Flagged'))!;
		assert.deepStrictEqual(texts(flaggedHeading), [`[[${cardB._id}]] (flag removed)`]);

		const stored = normaliseLogRows(f.local.get(KEYS.logRows('2026-12-12')));
		assert.strictEqual(stored.line, line._id);
	});

	await t('a user bullet that looks like a log line is never touched', async () => {
		const f = fakePlugin();
		const card = f.create(['Card']);
		let d = recordRating(emptyDay('2026-12-12', 'ios'), 'remembered', card._id, 'T', 5_000);
		await writeDayToLog(f.plugin, d);
		const log = [...f.rems.values()].find((r) => f.str(r.text) === 'Study Pad Log')!;
		// The user writes their own bullet that happens to start like a log line.
		const lookalike = f.create([`2026-12-12 · iPad / iPhone my own note`], log._id);
		const kid = f.create(['child of my note'], lookalike._id);
		d = recordRating(d, 'remembered', card._id, 'T', 5_000);
		await writeDayToLog(f.plugin, d);
		assert.strictEqual(f.str(lookalike.text), '2026-12-12 · iPad / iPhone my own note', 'user bullet untouched');
		assert.strictEqual(f.rems.get(kid._id)!.parent, lookalike._id, 'its child untouched');
		assert.strictEqual(f.removeCalls(), 0);
	});

	console.log(`\n${passed} log tests passed`);
})().catch((e) => {
	console.error(e);
	process.exit(1);
});
