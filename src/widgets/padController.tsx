// Invisible widget that lives in the flashcard queue toolbar.
// It reads the controller, drives the queue, and keeps the daily study log.
import { AppEvents, renderWidget, useAPIEventListener, usePlugin, QueueItemType } from '@remnote/plugin-sdk';
import { useEffect, useRef } from 'react';
import { AllProfiles, decide, defaultAllProfiles, Profile, ProfileSettings, scoreToAction } from '../lib/model';
import { recordFlag, recordRating, topicFromPath, DayStats, localDate } from '../lib/stats';
import {
	activeProfile,
	ancestorNames,
	debug,
	KEYS,
	loadDay,
	loadProfiles,
	MSG,
	saveDay,
	isFlagged,
	setFlagged,
	writeDayToLog,
} from '../lib/runtime';

const CARD_SCREENS = new Set<number>([
	QueueItemType.ForwardCard,
	QueueItemType.BackwardCard,
	QueueItemType.EditInQueue,
	QueueItemType.ClozeCard,
]);
const POLL_MS = 16;
const WRITE_EVERY = 10; // ratings between log writes
const WRITE_IDLE_MS = 20_000;

function PadController() {
	const plugin = usePlugin();

	const profiles = useRef<AllProfiles>(defaultAllProfiles());
	const profile = useRef<Profile>('computer');
	const settings = (): ProfileSettings => profiles.current[profile.current];

	const revealedAt = useRef<number>(Infinity);
	const cardLoadedAt = useRef<number>(Date.now());
	const currentCardId = useRef<string | undefined>(undefined);
	const currentRemId = useRef<string | undefined>(undefined);
	// Card that last set a flag: pressing Y again on that same card removes it.
	const flaggedByCard = useRef<string | undefined>(undefined);
	const busy = useRef(false);
	const prevPressed = useRef<Map<number, boolean[]>>(new Map());

	const day = useRef<DayStats | undefined>(undefined);
	const sinceWrite = useRef(0);
	const writeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
	const sessionStart = useRef(Date.now());
	const sessionCards = useRef(0);
	const sessionForgot = useRef(0);
	const goalToastShown = useRef(false);

	// ---------- settings ----------
	const reloadSettings = async () => {
		profiles.current = await loadProfiles(plugin);
		profile.current = await activeProfile(plugin);
		debug(plugin, 'profile', profile.current, settings());
	};

	useEffect(() => {
		reloadSettings().then(resume);
		return () => {
			flushLog();
		};
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);

	useAPIEventListener(AppEvents.MessageBroadcast, undefined, async (msg: any) => {
		const type = msg?.message?.type;
		if (type === MSG.settingsChanged) reloadSettings();
		if (type === MSG.writeLogNow) flushLog(true);
	});

	// ---------- day stats ----------
	const getDay = async () => {
		const today = localDate();
		if (!day.current || day.current.date !== today || day.current.profile !== profile.current) {
			day.current = await loadDay(plugin, profile.current, today);
		}
		return day.current;
	};

	const startSession = async () => {
		sessionStart.current = Date.now();
		sessionCards.current = 0;
		sessionForgot.current = 0;
		goalToastShown.current = false;
		const d = await getDay();
		day.current = { ...d, sessions: d.sessions + 1 };
		await saveDay(plugin, day.current);
		publishLive();
	};

	const publishLive = () => {
		const live = {
			profile: profile.current,
			sessionCards: sessionCards.current,
			sessionForgot: sessionForgot.current,
			sessionStart: sessionStart.current,
			goalMinutes: settings().sessionGoalMinutes,
			goalToastShown: goalToastShown.current,
		};
		plugin.storage.setSession(KEYS.live, live);
		plugin.messaging.broadcast({ type: MSG.live, live });
	};

	const scheduleWrite = () => {
		if (writeTimer.current) clearTimeout(writeTimer.current);
		writeTimer.current = setTimeout(() => flushLog(), WRITE_IDLE_MS);
		if (sinceWrite.current >= WRITE_EVERY) flushLog();
	};

	const flushLog = async (announce = false) => {
		if (writeTimer.current) clearTimeout(writeTimer.current);
		sinceWrite.current = 0;
		const d = day.current;
		if (!d) return;
		try {
			await writeDayToLog(plugin, d);
			if (announce) plugin.app.toast('Study Pad: log updated');
		} catch (e) {
			debug(plugin, 'log write failed', e);
		}
	};

	/** After a card leaves the screen, read its newest repetition (works for taps and controller). */
	const recordFinishedCard = async (cardId: string | undefined, remId: string | undefined, loadedAt: number) => {
		if (!cardId) return;
		try {
			const card = await plugin.card.findOne(cardId);
			const last = card?.repetitionHistory?.[card.repetitionHistory.length - 1];
			if (!last || last.date < loadedAt - 2000) return;
			const action = scoreToAction(last.score);
			if (!action) return;
			const key = `${cardId}:${last.date}`;
			const seen = ((await plugin.storage.getSession<string[]>(KEYS.recorded)) ?? []) as string[];
			if (seen.includes(key)) return;
			await plugin.storage.setSession(KEYS.recorded, [...seen.slice(-49), key]);
			const topic = remId ? topicFromPath(await ancestorNames(plugin, remId)) : undefined;
			const d = await getDay();
			day.current = recordRating(d, action, remId, topic, Date.now() - loadedAt);
			await saveDay(plugin, day.current);
			if (action !== 'skip') sessionCards.current += 1;
			if (action === 'forgot') sessionForgot.current += 1;
			sinceWrite.current += 1;
			publishLive();
			scheduleWrite();
			checkGoal();
		} catch (e) {
			debug(plugin, 'record failed', e);
		}
	};

	const checkGoal = () => {
		const goal = settings().sessionGoalMinutes;
		if (!goal || goalToastShown.current) return;
		if (Date.now() - sessionStart.current >= goal * 60_000) {
			goalToastShown.current = true;
			publishLive();
			plugin.app.toast(`${goal} minutes done: ${sessionCards.current} cards. Finish this card and stop, or keep going.`);
		}
	};

	const trackCurrentCard = async () => {
		const card = await plugin.queue.getCurrentCard();
		currentCardId.current = card?._id;
		currentRemId.current = card?.remId;
		cardLoadedAt.current = Date.now();
		revealedAt.current = (await plugin.queue.hasRevealedAnswer()) ? Date.now() - 10_000 : Infinity;
		await plugin.storage.setSession(KEYS.pending, {
			cardId: currentCardId.current,
			remId: currentRemId.current,
			loadedAt: cardLoadedAt.current,
		});
	};

	/** If the widget was re-created mid-queue, pick up where the last instance left off. */
	const resume = async () => {
		const pending = await plugin.storage.getSession<any>(KEYS.pending);
		const live = await plugin.storage.getSession<any>(KEYS.live);
		const fresh = live && typeof live.sessionStart === 'number' && Date.now() - live.sessionStart < 3 * 3600_000;
		if (fresh) {
			sessionStart.current = live.sessionStart;
			sessionCards.current = live.sessionCards ?? 0;
			sessionForgot.current = live.sessionForgot ?? 0;
			goalToastShown.current = !!live.goalToastShown;
		} else {
			await startSession();
		}
		await trackCurrentCard();
		if (pending?.cardId && pending.cardId !== currentCardId.current) {
			recordFinishedCard(pending.cardId, pending.remId, pending.loadedAt ?? Date.now());
		}
	};

	useAPIEventListener(AppEvents.QueueLoadCard, undefined, async () => {
		const prev = { id: currentCardId.current, rem: currentRemId.current, at: cardLoadedAt.current };
		await trackCurrentCard();
		if (prev.id && prev.id !== currentCardId.current) recordFinishedCard(prev.id, prev.rem, prev.at);
	});
	useAPIEventListener(AppEvents.RevealAnswer, undefined, () => {
		revealedAt.current = Date.now();
	});
	useAPIEventListener(AppEvents.QueueEnter, undefined, async () => {
		await reloadSettings();
		await startSession();
		await trackCurrentCard();
	});
	useAPIEventListener(AppEvents.QueueExit, undefined, async () => {
		await recordFinishedCard(currentCardId.current, currentRemId.current, cardLoadedAt.current);
		currentCardId.current = undefined;
		flushLog();
	});

	// ---------- controller ----------
	const rumble = (pad: Gamepad | null, strong: number) => {
		if (!settings().rumble || !pad) return;
		const act: any = (pad as any).vibrationActuator;
		try {
			act?.playEffect?.('dual-rumble', { duration: 90, strongMagnitude: strong, weakMagnitude: strong });
		} catch {
			/* not supported */
		}
	};

	const handlePress = async (button: number, pad: Gamepad | null) => {
		if (busy.current) return;
		const settingsOpenAt = Number((await plugin.storage.getSession(KEYS.bindingOpen)) ?? 0);
		if (Date.now() - settingsOpenAt < 5000) return; // settings window is open and capturing buttons
		busy.current = true;
		try {
			const screen = await plugin.queue.getCurrentQueueScreenType();
			const nonCardSlide = screen !== undefined && !CARD_SCREENS.has(screen);
			const answerShown = !!(await plugin.queue.hasRevealedAnswer());
			if (answerShown && revealedAt.current === Infinity) revealedAt.current = Date.now() - 10_000;
			const effect = decide(settings(), button, {
				answerShown,
				msSinceReveal: Date.now() - revealedAt.current,
				lookback: !!(await plugin.queue.inLookbackMode()),
				nonCardSlide,
			});
			debug(plugin, 'button', button, effect);
			switch (effect.kind) {
				case 'reveal':
					await plugin.queue.showAnswer();
					revealedAt.current = Date.now();
					break;
				case 'rate':
					await plugin.queue.rateCurrentCard(effect.score as any);
					if (effect.action === 'forgot') rumble(pad, 0.6);
					break;
				case 'undo':
					await plugin.queue.goBackToPreviousCard();
					break;
				case 'flag': {
					const remId = currentRemId.current ?? (await plugin.queue.getCurrentCard())?.remId;
					const cardId = currentCardId.current ?? (await plugin.queue.getCurrentCard())?._id;
					if (!remId) break;
					// Y adds a flag. Only a second press on the same card removes it, so the
					// boxes of one image occlusion (one shared Rem) can't cancel each other out.
					const was = await isFlagged(plugin, remId);
					const want = !(was && cardId !== undefined && flaggedByCard.current === cardId);
					const state = was === want ? was : await setFlagged(plugin, remId, want);
					if (state === undefined) {
						plugin.app.toast('Study Pad: could not flag this card');
						break;
					}
					flaggedByCard.current = state ? cardId : undefined;
					const d = await getDay();
					day.current = recordFlag(d, remId, state);
					await saveDay(plugin, day.current);
					await flushLog(); // write now, so a flag at the end of a session isn't lost
					rumble(pad, 0.3);
					plugin.app.toast(state ? (was ? '🚩 Already flagged' : '🚩 Flagged for review') : 'Flag removed');
					break;
				}
				case 'ignore':
					break;
			}
		} catch (e) {
			debug(plugin, 'press failed', e);
		} finally {
			busy.current = false;
		}
	};

	useEffect(() => {
		const timer = setInterval(() => {
			const pads = typeof navigator.getGamepads === 'function' ? navigator.getGamepads() : [];
			for (const pad of Array.from(pads ?? [])) {
				if (!pad) continue;
				const prev = prevPressed.current.get(pad.index) ?? [];
				pad.buttons.forEach((b, i) => {
					const down = b.pressed || b.value > 0.5;
					if (down && !prev[i]) handlePress(i, pad);
					prev[i] = down;
				});
				prevPressed.current.set(pad.index, prev);
			}
		}, POLL_MS);
		return () => clearInterval(timer);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);

	return <div />;
}

renderWidget(PadController);
