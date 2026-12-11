import { declareIndexPlugin, ReactRNPlugin, WidgetLocation } from '@remnote/plugin-sdk';
import '../style.css';
import { defaultAllProfiles } from '../lib/model';
import { activeProfile, flagTagRem, KEYS, loadDay, SETTING, writeDayToLog } from '../lib/runtime';

async function onActivate(plugin: ReactRNPlugin) {
	// First run: store default settings for all three device types.
	if ((await plugin.storage.getSynced(KEYS.profiles)) == undefined) {
		await plugin.storage.setSynced(KEYS.profiles, defaultAllProfiles());
	}

	await plugin.settings.registerBooleanSetting({
		id: SETTING.logEnabled,
		title: 'Write a daily study log',
		description:
			'After each session, write a summary (cards, forgot rate, minutes, topics, forgotten and flagged cards) to the log page.',
		defaultValue: true,
	});
	await plugin.settings.registerStringSetting({
		id: SETTING.logName,
		title: 'Log page name',
		description: 'Top-level page the daily log is written to. Created if it does not exist.',
		defaultValue: 'Study Pad Log',
	});
	await plugin.settings.registerStringSetting({
		id: SETTING.tagName,
		title: 'Flag tag name',
		description: 'Tag added to a card when you press the Flag button. Created if it does not exist.',
		defaultValue: 'Review with Claude',
	});
	await plugin.settings.registerBooleanSetting({
		id: SETTING.debug,
		title: 'Debug logging',
		description: 'Write button presses and decisions to the browser console.',
		defaultValue: false,
	});

	await plugin.app.registerWidget('padController', WidgetLocation.QueueToolbar, {
		dimensions: { height: 0, width: 0 },
	});
	await plugin.app.registerWidget('padHints', WidgetLocation.QueueBelowTopBar, {
		dimensions: { height: 'auto', width: '100%' },
	});
	// Settings open as a full page (pane); popups stay a fixed small height in RemNote.
	await plugin.app.registerWidget('padSettings', WidgetLocation.Pane, {
		dimensions: { height: 'auto', width: '100%' },
		widgetTabTitle: 'Study Pad settings',
	});

	await plugin.app.registerCommand({
		id: 'studypad-settings',
		name: 'Study Pad: Controller settings',
		description: 'Set up buttons separately for Computer, iPad and Android',
		quickCode: 'pad',
		action: async () => {
			await plugin.window.openWidgetInPane('padSettings');
		},
	});
	await plugin.app.registerCommand({
		id: 'studypad-write-log',
		name: "Study Pad: Write today's log now",
		action: async () => {
			const day = await loadDay(plugin, await activeProfile(plugin));
			await writeDayToLog(plugin, day);
			await plugin.app.toast('Study Pad: log updated');
		},
	});
	await plugin.app.registerCommand({
		id: 'studypad-open-flagged',
		name: 'Study Pad: Open flagged cards',
		description: 'Open the tag page listing every card flagged for review',
		action: async () => {
			const tag = await flagTagRem(plugin);
			if (tag) await plugin.window.openRem(tag);
		},
	});
}

async function onDeactivate(_: ReactRNPlugin) {}

declareIndexPlugin(onActivate, onDeactivate);
