// Settings window: separate settings for Computer, iPad/iPhone and Android, a setup wizard,
// a button table and a live tester.
import { renderWidget, usePlugin } from '@remnote/plugin-sdk';
import { useEffect, useRef, useState } from 'react';
import {
	Action,
	ACTION_LABEL,
	ACTIONS,
	actionFor,
	AllProfiles,
	bind,
	buttonNameFor,
	defaultAllProfiles,
	defaultMapping,
	defaultProfileSettings,
	KNOWN_BUTTONS,
	Layout,
	Profile,
	PROFILE_LABEL,
	PROFILES,
	ProfileSettings,
} from '../lib/model';
import { detectedProfile, KEYS, loadDay, loadProfiles, MSG, saveProfiles, writeDayToLog } from '../lib/runtime';

type WizardStep = 'letterA' | 'remembered' | 'forgot' | 'flag' | 'undo' | 'done';
const WIZARD_TEXT: Record<Exclude<WizardStep, 'done'>, string> = {
	letterA: 'Press the button printed with the letter A.',
	remembered: 'Press the button you want for REMEMBERED.',
	forgot: 'Press the button you want for FORGOT.',
	flag: 'Press the button you want for FLAG FOR REVIEW (or tap Skip).',
	undo: 'Press the button you want for UNDO (or tap Skip).',
};

const box: React.CSSProperties = {
	border: '1px solid rgba(127,127,127,0.35)',
	borderRadius: 8,
	padding: 12,
	marginBottom: 12,
};
const btn: React.CSSProperties = {
	border: '1px solid rgba(127,127,127,0.5)',
	borderRadius: 6,
	padding: '4px 10px',
	marginRight: 6,
	marginBottom: 6,
	background: 'transparent',
	color: 'inherit',
	cursor: 'pointer',
};

function PadSettings() {
	const plugin = usePlugin();
	const [all, setAll] = useState<AllProfiles>(defaultAllProfiles());
	const [tab, setTab] = useState<Profile>('computer');
	const [detected, setDetected] = useState<Profile>('computer');
	const [override, setOverride] = useState<string>('auto');
	const [lastPressed, setLastPressed] = useState<number | undefined>(undefined);
	const [wizard, setWizard] = useState<WizardStep | undefined>(undefined);
	const [draft, setDraft] = useState<ProfileSettings | undefined>(undefined);
	const wizardRef = useRef<{ step?: WizardStep; draft?: ProfileSettings }>({});
	const prev = useRef<Map<number, boolean[]>>(new Map());

	useEffect(() => {
		(async () => {
			await plugin.storage.setSession(KEYS.bindingOpen, Date.now());
			const d = await detectedProfile(plugin);
			const o = (await plugin.storage.getLocal<string>(KEYS.override)) || 'auto';
			setDetected(d);
			setOverride(o);
			setTab(o !== 'auto' && (PROFILES as string[]).includes(o) ? (o as Profile) : d);
			setAll(await loadProfiles(plugin));
		})();
		// Heartbeat: while this window is open, the queue ignores the controller (so setup presses don't rate cards).
		const beat = setInterval(() => plugin.storage.setSession(KEYS.bindingOpen, Date.now()), 2000);
		return () => {
			clearInterval(beat);
			plugin.storage.setSession(KEYS.bindingOpen, 0);
		};
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);

	const s = all[tab];

	const update = async (next: ProfileSettings, profile: Profile = tab) => {
		const nextAll = { ...all, [profile]: next };
		setAll(nextAll);
		await saveProfiles(plugin, nextAll);
	};

	// ---------- live button capture ----------
	const onPress = (i: number) => {
		setLastPressed(i);
		const w = wizardRef.current;
		if (!w.step || w.step === 'done' || !w.draft) return;
		let d = w.draft;
		let nextStep: WizardStep = 'done';
		if (w.step === 'letterA') {
			const layout: Layout = i === 1 ? 'nintendo' : 'xbox';
			d = { ...d, layout, mapping: {} };
			nextStep = 'remembered';
		} else if (w.step === 'remembered') {
			d = bind(d, i, 'remembered');
			nextStep = 'forgot';
		} else if (w.step === 'forgot') {
			if (actionFor(d, i) === 'remembered') return; // same button twice: ignore
			d = bind(d, i, 'forgot');
			nextStep = 'flag';
		} else if (w.step === 'flag') {
			if (actionFor(d, i) !== 'none') return;
			d = bind(d, i, 'flag');
			nextStep = 'undo';
		} else if (w.step === 'undo') {
			if (actionFor(d, i) !== 'none') return;
			d = bind(d, i, 'undo');
			nextStep = 'done';
		}
		wizardRef.current = { step: nextStep, draft: d };
		setDraft(d);
		setWizard(nextStep);
	};

	useEffect(() => {
		const t = setInterval(() => {
			const pads = typeof navigator.getGamepads === 'function' ? navigator.getGamepads() : [];
			for (const pad of Array.from(pads ?? [])) {
				if (!pad) continue;
				const p = prev.current.get(pad.index) ?? [];
				pad.buttons.forEach((b, i) => {
					const down = b.pressed || b.value > 0.5;
					if (down && !p[i]) onPress(i);
					p[i] = down;
				});
				prev.current.set(pad.index, p);
			}
		}, 16);
		return () => clearInterval(t);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);

	const startWizard = () => {
		wizardRef.current = { step: 'letterA', draft: { ...s } };
		setDraft({ ...s });
		setWizard('letterA');
	};
	const skipStep = () => {
		const w = wizardRef.current;
		const next: WizardStep = w.step === 'flag' ? 'undo' : 'done';
		wizardRef.current = { ...w, step: next };
		setWizard(next);
	};
	const finishWizard = async () => {
		if (draft) await update(draft);
		wizardRef.current = {};
		setWizard(undefined);
		setDraft(undefined);
		plugin.app.toast(`Study Pad: buttons saved for ${PROFILE_LABEL[tab]}`);
	};
	const cancelWizard = () => {
		wizardRef.current = {};
		setWizard(undefined);
		setDraft(undefined);
	};

	const setOverrideTo = async (v: string) => {
		setOverride(v);
		await plugin.storage.setLocal(KEYS.override, v === 'auto' ? undefined : v);
		await plugin.messaging.broadcast({ type: MSG.settingsChanged });
		if (v !== 'auto') setTab(v as Profile);
	};

	const copyToOthers = async () => {
		const nextAll = { ...all };
		for (const p of PROFILES) if (p !== tab) nextAll[p] = { ...s, mapping: { ...s.mapping } };
		setAll(nextAll);
		await saveProfiles(plugin, nextAll);
		plugin.app.toast(`Copied ${PROFILE_LABEL[tab]} settings to the other device types`);
	};

	const active = override !== 'auto' ? (override as Profile) : detected;

	return (
		<div style={{ padding: 16, fontSize: 14, lineHeight: 1.4, maxWidth: 760, margin: '0 auto', height: '100%', overflowY: 'auto', boxSizing: 'border-box' }}>
			<h2 style={{ fontSize: 20, fontWeight: 600, margin: '0 0 4px' }}>Study Pad settings</h2>
			<div style={{ opacity: 0.75, marginBottom: 12 }}>
				This device is using <b>{PROFILE_LABEL[active]}</b> settings
				{override === 'auto' ? ` (detected automatically)` : ` (chosen manually)`}. Settings save as you change them.
			</div>

			<div style={box}>
				<b>Which settings this device uses: </b>
				<select value={override} onChange={(e) => setOverrideTo(e.target.value)} style={{ color: 'inherit', background: 'transparent' }}>
					<option value="auto">Automatic ({PROFILE_LABEL[detected]})</option>
					{PROFILES.map((p) => (
						<option key={p} value={p}>
							{PROFILE_LABEL[p]}
						</option>
					))}
				</select>
			</div>

			<div style={{ marginBottom: 12 }}>
				{PROFILES.map((p) => (
					<button
						key={p}
						onClick={() => setTab(p)}
						style={{ ...btn, fontWeight: tab === p ? 700 : 400, borderWidth: tab === p ? 2 : 1 }}
					>
						{PROFILE_LABEL[p]}
						{p === active ? ' (this device)' : ''}
					</button>
				))}
			</div>

			<div style={box}>
				<b>Quick setup for {PROFILE_LABEL[tab]}</b>
				{!wizard && (
					<div>
						<p style={{ margin: '6px 0' }}>
							Press the buttons you want, one at a time. Every other button is switched off.
							{tab !== active ? ' Your controller must be connected to this device to do this.' : ''}
						</p>
						<button style={btn} onClick={startWizard}>
							Start setup
						</button>
					</div>
				)}
				{wizard && wizard !== 'done' && (
					<div>
						<p style={{ margin: '6px 0', fontSize: 16 }}>👉 {WIZARD_TEXT[wizard]}</p>
						{(wizard === 'flag' || wizard === 'undo') && (
							<button style={btn} onClick={skipStep}>
								Skip
							</button>
						)}
						<button style={btn} onClick={cancelWizard}>
							Cancel
						</button>
					</div>
				)}
				{wizard === 'done' && draft && (
					<div>
						<p style={{ margin: '6px 0' }}>Done. New buttons:</p>
						<ul style={{ margin: '0 0 8px 18px' }}>
							{Object.entries(draft.mapping).map(([b, a]) => (
								<li key={b}>
									{buttonNameFor(Number(b), draft.layout)}: {ACTION_LABEL[a as Action]}
								</li>
							))}
						</ul>
						<button style={btn} onClick={finishWizard}>
							Save
						</button>
						<button style={btn} onClick={cancelWizard}>
							Discard
						</button>
					</div>
				)}
			</div>

			<div style={box}>
				<b>Live test: </b>
				{lastPressed === undefined
					? 'press any button on the controller.'
					: `${buttonNameFor(lastPressed, s.layout)} → ${ACTION_LABEL[actionFor(s, lastPressed)]}`}
			</div>

			<div style={box}>
				<b>Buttons ({PROFILE_LABEL[tab]})</b>
				<table style={{ width: '100%', marginTop: 6, borderCollapse: 'collapse' }}>
					<tbody>
						{KNOWN_BUTTONS.map((i) => (
							<tr key={i} style={{ background: lastPressed === i ? 'rgba(127,127,255,0.15)' : undefined }}>
								<td style={{ padding: '3px 6px' }}>{buttonNameFor(i, s.layout)}</td>
								<td style={{ padding: '3px 6px' }}>
									<select
										value={actionFor(s, i)}
										onChange={(e) => update(bind(s, i, e.target.value as Action))}
										style={{ color: 'inherit', background: 'transparent' }}
									>
										{ACTIONS.map((a) => (
											<option key={a} value={a}>
												{ACTION_LABEL[a]}
											</option>
										))}
									</select>
								</td>
							</tr>
						))}
					</tbody>
				</table>
			</div>

			<div style={box}>
				<b>Options ({PROFILE_LABEL[tab]})</b>
				<label style={{ display: 'block', marginTop: 6 }}>
					<input type="checkbox" checked={s.enabled} onChange={(e) => update({ ...s, enabled: e.target.checked })} /> Use the
					controller on {PROFILE_LABEL[tab]}
				</label>
				<label style={{ display: 'block', marginTop: 6 }}>
					Letters on my controller:{' '}
					<select
						value={s.layout}
						onChange={(e) => update({ ...s, layout: e.target.value as Layout })}
						style={{ color: 'inherit', background: 'transparent' }}
					>
						<option value="xbox">Xbox style (A at the bottom)</option>
						<option value="nintendo">Nintendo style (A on the right)</option>
					</select>
				</label>
				<label style={{ display: 'block', marginTop: 6 }}>
					Ignore ratings for{' '}
					<input
						type="number"
						min={0}
						max={2000}
						step={50}
						value={s.revealGuardMs}
						onChange={(e) => update({ ...s, revealGuardMs: Number(e.target.value) })}
						style={{ width: 70, color: 'inherit', background: 'transparent' }}
					/>{' '}
					ms after the answer appears (stops one double-press from flipping and rating)
				</label>
				<label style={{ display: 'block', marginTop: 6 }}>
					<input
						type="checkbox"
						checked={s.offButtonsReveal}
						onChange={(e) => update({ ...s, offButtonsReveal: e.target.checked })}
					/>{' '}
					Buttons set to Off can still flip a card
				</label>
				<label style={{ display: 'block', marginTop: 6 }}>
					<input type="checkbox" checked={s.showHintBar} onChange={(e) => update({ ...s, showHintBar: e.target.checked })} />{' '}
					Show the button hints and session timer above the cards
				</label>
				<label style={{ display: 'block', marginTop: 6 }}>
					Remind me after{' '}
					<input
						type="number"
						min={0}
						max={240}
						value={s.sessionGoalMinutes}
						onChange={(e) => update({ ...s, sessionGoalMinutes: Number(e.target.value) })}
						style={{ width: 60, color: 'inherit', background: 'transparent' }}
					/>{' '}
					minutes of cards (0 = no reminder)
				</label>
				<label style={{ display: 'block', marginTop: 6 }}>
					<input type="checkbox" checked={s.rumble} onChange={(e) => update({ ...s, rumble: e.target.checked })} /> Short rumble on
					Forgot and Flag (works on computers and Android, not iPad)
				</label>
				<div style={{ marginTop: 10 }}>
					<button style={btn} onClick={() => update({ ...defaultProfileSettings(), mapping: defaultMapping(s.layout), layout: s.layout })}>
						Reset {PROFILE_LABEL[tab]} to defaults
					</button>
					<button style={btn} onClick={copyToOthers}>
						Copy these settings to the other device types
					</button>
				</div>
			</div>

			<div style={box}>
				<b>Study log</b>
				<p style={{ margin: '6px 0' }}>
					After each session, a summary is written to the log page set in the plugin's settings (cards, forgot rate, minutes, topics,
					forgotten and flagged cards).
				</p>
				<button
					style={btn}
					onClick={async () => {
						const day = await loadDay(plugin, active);
						if (!day.reviews && !day.flaggedRemIds.length) {
							plugin.app.toast('Study Pad: nothing to log yet today on this device');
							return;
						}
						await writeDayToLog(plugin, day);
						plugin.app.toast('Study Pad: log updated');
					}}
				>
					Write today's log now
				</button>
			</div>
		</div>
	);
}

renderWidget(PadSettings);
