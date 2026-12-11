// Thin bar under the queue's top bar: which button does what, plus this session's progress.
import { AppEvents, renderWidget, useAPIEventListener, usePlugin } from '@remnote/plugin-sdk';
import { useEffect, useState } from 'react';
import { defaultProfileSettings, hintText, PROFILE_LABEL, Profile, ProfileSettings } from '../lib/model';
import { activeProfile, KEYS, loadProfiles, MSG } from '../lib/runtime';

interface Live {
	sessionCards: number;
	sessionForgot: number;
	sessionStart: number;
	goalMinutes: number;
}

function clock(ms: number) {
	const s = Math.max(0, Math.floor(ms / 1000));
	return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function PadHints() {
	const plugin = usePlugin();
	const [settings, setSettings] = useState<ProfileSettings>(defaultProfileSettings());
	const [profile, setProfile] = useState<Profile>('computer');
	const [live, setLive] = useState<Live | undefined>(undefined);
	const [now, setNow] = useState(Date.now());
	const [padConnected, setPadConnected] = useState(false);

	const reload = async () => {
		const p = await activeProfile(plugin);
		setProfile(p);
		setSettings((await loadProfiles(plugin))[p]);
		setLive((await plugin.storage.getSession<Live>(KEYS.live)) ?? undefined);
	};

	useEffect(() => {
		reload();
		const t = setInterval(() => {
			setNow(Date.now());
			const pads = typeof navigator.getGamepads === 'function' ? Array.from(navigator.getGamepads() ?? []) : [];
			setPadConnected(pads.some((p) => !!p));
		}, 1000);
		return () => clearInterval(t);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);

	useAPIEventListener(AppEvents.MessageBroadcast, undefined, (msg: any) => {
		const type = msg?.message?.type;
		if (type === MSG.settingsChanged) reload();
		if (type === MSG.live) setLive(msg.message.live);
	});

	if (!settings.enabled || !settings.showHintBar) return null;

	const elapsed = live ? now - live.sessionStart : 0;
	const goal = live?.goalMinutes ? ` / ${live.goalMinutes}:00` : '';
	return (
		<div
			style={{
				display: 'flex',
				flexWrap: 'wrap',
				justifyContent: 'space-between',
				gap: 8,
				fontSize: 12,
				padding: '4px 12px',
				opacity: 0.8,
				fontFamily: 'inherit',
			}}
		>
			<span>
				🎮 {padConnected ? '' : '(press any button to connect) '}
				{hintText(settings)}
			</span>
			<span>
				{live ? `${live.sessionCards} cards · ${live.sessionForgot} forgot · ${clock(elapsed)}${goal}` : ''}
				{` · ${PROFILE_LABEL[profile]}`}
			</span>
		</div>
	);
}

renderWidget(PadHints);
