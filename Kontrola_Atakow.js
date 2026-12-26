/*
 * Kontrola Ataków v1.1.3
 * Autor: Mavionis
 *
 * Dla lidera plemienia: zbiera ataki, które gracze sami udostępnili (Ustawienia > Dzielenie się komendami),
 * z listy podanych wiosek. Skrypt niczego nie ocenia – lider kopiuje dane przyciskiem i sprawdza je z planem u siebie.
 *
 * Uruchom na dowolnej stronie gry i wklej cele: współrzędne i ID wioski, np. 500|500;1234
 *
 * Jedno kliknięcie = jedna strona:
 *  - „Następny cel”   – wczytuje jedną stronę informacji o wiosce (screen=info_village),
 *  - „Wojska”         – wczytuje jedną stronę jednego rozkazu (screen=info_command).
 * Nic nie wczytuje się samo: bez kolejki, bez licznika czasu, bez odświeżania.
 *
 * Skrypt tylko czyta. Nie wysyła wojsk, nie klika przycisków gry, nie używa cookies, niczego nie zapisuje
 * w przeglądarce i łączy się tylko z serwerem gry. Dane znikają po zamknięciu strony.
 */
(function () {
	'use strict';

	const NAME = 'Kontrola Ataków';
	const VERSION = 'v1.1.3';
	const SCHEMA = 'nexus-attack-check-v1';
	const NS = 'KontrolaAtakow';

	const UNITS = ['spear', 'sword', 'axe', 'archer', 'spy', 'light', 'marcher', 'heavy', 'ram', 'catapult', 'knight', 'snob'];
	const SIZES = { large: 'duży', medium: 'średni', small: 'mały' };

	const state = { targets: [], busy: false };

	// ---------- Narzędzia ----------
	const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
	const notify = (msg, type = 'InfoMessage') => {
		if (typeof UI !== 'undefined' && UI[type]) { UI[type](esc(msg)); } else { alert(msg); }
	};
	const pad = (n, len = 2) => String(n).padStart(len, '0');
	const clean = s => String(s).replace(/\s+/g, ' ').trim();
	const lastCoord = text => { const all = String(text).match(/\d{1,3}\|\d{1,3}/g); return all ? all[all.length - 1] : null; };
	const sitterParam = () => (Number(game_data.player.sitter) > 0 ? '&t=' + game_data.player.id : '');
	const gameUrl = (screen, params) => `/game.php?village=${game_data.village.id}${sitterParam()}&screen=${screen}${params}`;
	// Czas serwera trzymamy „zapisany jak UTC”, żeby strefa przeglądarki nie miała znaczenia.
	const serverOffset = () => (Number(window.server_utc_diff) || 0) * 1000;
	const formatTime = t => {
		const d = new Date(t);
		return `${pad(d.getUTCDate())}.${pad(d.getUTCMonth() + 1)} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}:${pad(d.getUTCMilliseconds(), 3)}`;
	};

	async function getPage(url) {
		const html = await $.get(url);
		// DOMParser nie uruchamia skryptów i nie pobiera obrazków z wczytanej strony
		return new DOMParser().parseFromString(html, 'text/html');
	}

	// ---------- Lista celów ----------
	// „500|500;1234” albo współrzędne i link do wioski z „id=1234”
	function parseTargets(text) {
		const errors = [], map = new Map();
		text.split('\n').forEach((line, i) => {
			if (!line.trim()) { return; }
			const coord = lastCoord(line);
			const rest = coord ? line.replace(coord, ' ') : '';
			const id = (rest.match(/[?&;]id=(\d+)/) || rest.match(/^[\s;,()]*(\d+)[\s;,]*$/) || [])[1];
			if (!coord || !id) { errors.push(`wiersz ${i + 1}: potrzebne są współrzędne i ID wioski, a jest „${clean(line)}”`); return; }
			if (!map.has(coord)) { map.set(coord, { coord, id: Number(id), commands: null, checkedAt: null, error: null, incomplete: false }); }
		});
		return { targets: [...map.values()], errors };
	}

	// ---------- Odczyt stron ----------
	function readCommands(doc, target) {
		const info = doc.querySelector('#content_value');
		// bez tego strona błędu wyglądałaby jak „brak ataków”
		const isTarget = info && [...info.querySelectorAll('td')].some(td => td.textContent.trim() === target.coord);
		if (!isTarget) { throw `gra nie pokazała strony wioski ${target.coord}. Odśwież grę i spróbuj ponownie.`; }
		const box = info.querySelector('#commands_outgoings');
		if (!box) { return { commands: [], incomplete: false }; }
		const rows = [...box.querySelectorAll('.command-row')];
		const commands = [];
		rows.forEach(row => {
			const icon = row.querySelector('[data-command-id]');
			const timer = row.querySelector('[data-endtime]');
			if (!icon || !timer || icon.dataset.commandType !== 'attack') { return; }
			const images = [...row.querySelectorAll('.icon-container img, [data-command-id] img')].map(img => img.getAttribute('src') || '');
			const hasIcon = name => images.some(src => src.includes(`/command/${name}.`));
			const size = images.map(src => (src.match(/attack_(small|medium|large)\b/) || [])[1]).find(Boolean) || null;
			const label = clean((row.querySelector('.quickedit-label') || row).textContent);
			const link = row.querySelector('a[href*="info_command"]');
			// udostępniony rozkaz ma link „type=other” i ikonę „commandicon-ally”; bez obu to rozkaz własny (etykieta bez gracza)
			const shared = (!!link && /[?&]type=other\b/.test(link.getAttribute('href'))) || !!row.querySelector('.commandicon-ally');
			const own = !shared;
			const ms = row.querySelector('td .small');
			commands.push({
				id: Number(icon.dataset.commandId), own, label, size,
				noble: hasIcon('snob'), spy: hasIcon('spy'), knight: hasIcon('knight'),
				arrival: Number(timer.dataset.endtime) * 1000 + (ms ? parseInt(ms.textContent, 10) || 0 : 0),
				player: own ? game_data.player.name : null, origin: null, originId: null, units: null, catapultTarget: null, details: false
			});
		});
		const total = Number(box.dataset.commands);
		return { commands, incomplete: total > rows.length };
	}

	function readDetails(doc, command) {
		const info = doc.querySelector('#content_value');
		const title = info && info.querySelector('#quickedit-rename');
		const anchors = info ? info.querySelectorAll('.village_anchor') : [];
		if (!title || title.dataset.id !== String(command.id) || anchors.length < 2) { throw 'gra nie pokazała tego rozkazu. Mógł już dojść, zostać wycofany albo nie jest udostępniony.'; }
		const origin = lastCoord(anchors[0].textContent);
		const player = info.querySelector('a[href*="info_player"]');
		command.origin = origin;
		command.originId = Number(anchors[0].dataset.id) || null;
		if (player) { command.player = clean(player.textContent); }
		// gdy atak ma cel katapult, gra dodaje trzeci wiersz pod wioską docelową (nazwa budynku w języku gry)
		const targetRow = anchors[1].closest('tr');
		const heading = targetRow.previousElementSibling && targetRow.previousElementSibling.querySelector('td[rowspan]');
		const extraRow = heading && heading.rowSpan > 2 ? targetRow.nextElementSibling : null;
		command.catapultTarget = extraRow ? clean(extraRow.lastElementChild.textContent) || null : null;
		const cells = [...info.querySelectorAll('td.unit-item[data-unit-count]')];
		if (cells.length) {
			command.units = {};
			cells.forEach(td => {
				const m = td.className.match(/unit-item-(\w+)/);
				if (m) { command.units[m[1]] = Number(td.dataset.unitCount) || 0; }
			});
			command.noble = command.units.snob > 0;
		}
		command.details = true;
	}

	// ---------- Panel ----------
	const checked = () => state.targets.filter(t => t.commands);
	const sizeText = c => [SIZES[c.size], c.noble && 'gruby', c.spy && 'zwiadowcy', c.knight && 'rycerz'].filter(Boolean).join(' + ') || '?';

	function unitsCell(c) {
		if (c.units) {
			return (UNITS.filter(u => c.units[u] > 0).map(u => `<span style="white-space:nowrap"><img src="${esc(window.image_base || '/graphic/')}unit/unit_${u}.webp" alt="${u}" title="${u}"> ${c.units[u]}</span>`).join(' ') || 'brak') + (c.catapultTarget ? `<br><small>katapulty: ${esc(c.catapultTarget)}</small>` : '');
		}
		return c.details ? 'niewidoczne' : `<a href="#" class="${NS}_details" data-id="${c.id}">Wojska</a>`;
	}

	const rowHtml = (t, c) => `<tr>
			<td>${t.coord}</td>
			<td>${esc(c.origin ? `${c.player || '?'} (${c.origin})` : c.own ? `${c.player}: ${c.label}` : c.label)}</td>
			<td>${sizeText(c)}</td>
			<td>${formatTime(c.arrival + serverOffset())}</td>
			<td>${unitsCell(c)}</td>
		</tr>`;

	function renderResults() {
		const done = checked();
		const next = state.targets.find(t => !t.commands);
		const total = done.reduce((n, t) => n + t.commands.length, 0);
		const empty = done.filter(t => !t.commands.length);
		$(`#${NS}_next`).prop('disabled', state.busy || !next).text(next ? `Następny cel: ${next.coord}` : 'Wszystkie cele wczytane');
		$(`#${NS}_load`).prop('disabled', state.busy);
		$(`#${NS}_copy`).prop('disabled', !done.length);
		$(`#${NS}_run`).toggle(state.targets.length > 0);
		$(`#${NS}_summary`).html(`Wczytane cele: <b>${done.length}/${state.targets.length}</b> · ataki: <b>${total}</b>`);
		$(`#${NS}_warnings`).html([
			...state.targets.filter(t => t.error).map(t => `${t.coord}: ${t.error}`),
			...state.targets.filter(t => t.incomplete).map(t => `${t.coord}: gra pokazała tylko część rozkazów.`),
			...(empty.length ? [`Bez widocznych ataków: ${empty.map(t => t.coord).join(', ')}`] : [])
		].map(w => `<div>${esc(w)}</div>`).join(''));
		$(`#${NS}_rows`).html(done.flatMap(t => t.commands.map(c => rowHtml(t, c))).join('') || `<tr><td colspan="5">${done.length ? 'Brak ataków.' : 'Kliknij „Następny cel”.'}</td></tr>`);
		$(`#${NS}_again`).html(done.length ? 'Wczytaj ponownie: ' + done.map(t => `<a href="#" class="${NS}_recheck" data-coord="${t.coord}">${t.coord}</a>`).join(' ') : '');
	}

	function render() {
		$('#' + NS).remove();
		if (!$(`#${NS}_css`).length) {
			$('head').append(`<style id="${NS}_css">#${NS} label{display:inline;margin:0;white-space:nowrap}#${NS} input{vertical-align:middle}#${NS} small{color:#5a4a2a}#${NS}_rows td{vertical-align:top}</style>`);
		}
		$($('#content_value').length ? '#content_value' : '#mobileContent').first().prepend(`
			<div id="${NS}" class="vis" style="padding:8px;margin-bottom:10px">
				<h3 style="margin:0 0 6px 0">${NAME} <small>${VERSION}</small></h3>
				<div><b>Cele</b> – jeden w wierszu: <b>współrzędne;ID wioski</b></div>
				<textarea id="${NS}_list" rows="5" style="width:98%;margin:4px 0" placeholder="500|500;1234&#10;501|500;1235"></textarea>
				<div style="margin-top:4px"><button type="button" class="btn" id="${NS}_load">Ustaw cele</button></div>
				<div id="${NS}_errors" style="color:#b00000;margin-top:4px"></div>
				<div id="${NS}_run" style="display:none;margin-top:8px">
					<div>
						<button type="button" class="btn" id="${NS}_next"></button>
						<button type="button" class="btn" id="${NS}_copy">Kopiuj dane</button>
					</div>
					<div id="${NS}_summary" style="margin:6px 0"></div>
					<div id="${NS}_warnings" style="color:#9a6200"></div>
					<table class="vis" style="width:100%">
						<thead><tr><th>Cel</th><th>Gracz i wioska</th><th>Atak</th><th>Wejście</th><th>Wojska</th></tr></thead>
						<tbody id="${NS}_rows"></tbody>
					</table>
					<div id="${NS}_again" style="margin-top:4px"></div>
				</div>
			</div>`);

		$(`#${NS}_load`).on('click', () => run(loadTargets));
		$(`#${NS}_next`).on('click', () => run(() => checkTarget(state.targets.find(t => !t.commands))));
		$(`#${NS}_copy`).on('click', copyData);
		$('#' + NS).on('click', `.${NS}_details`, e => { e.preventDefault(); const id = Number($(e.currentTarget).attr('data-id')); run(() => loadDetails(id)); });
		$('#' + NS).on('click', `.${NS}_recheck`, e => { e.preventDefault(); const coord = $(e.currentTarget).attr('data-coord'); run(() => checkTarget(state.targets.find(t => t.coord === coord))); });
	}

	// ---------- Czynności (każda po jednym kliknięciu) ----------
	async function run(action) {
		if (state.busy) { return; }
		state.busy = true;
		renderResults();
		try { await action(); } catch (ex) { fail(ex); }
		state.busy = false;
		renderResults();
	}

	function errorText(ex) {
		if (typeof ex === 'string') { return ex; }
		if (ex && ex.status !== undefined) { return `serwer gry nie odpowiedział (kod ${ex.status}).`; }
		return 'błąd – ' + (ex && ex.message ? ex.message : ex);
	}

	function fail(ex) {
		notify(`${NAME}: ${errorText(ex)}`, 'ErrorMessage');
		console.error(NAME, ex);
	}

	async function loadTargets() {
		const { targets, errors } = parseTargets($(`#${NS}_list`).val());
		if (!targets.length && !errors.length) { throw 'wklej najpierw cele.'; }
		// cele wczytane wcześniej zachowują swoje dane
		const old = new Map(state.targets.map(t => [`${t.coord};${t.id}`, t]));
		state.targets = targets.map(t => old.get(`${t.coord};${t.id}`) || t);
		$(`#${NS}_errors`).html(errors.map(e => `<div>${esc(e)}</div>`).join(''));
	}

	async function checkTarget(t) {
		if (!t) { return; }
		t.error = null;
		try {
			const result = readCommands(await getPage(gameUrl('info_village', '&id=' + t.id)), t);
			// po ponownym sprawdzeniu zostawiamy wojska wczytane wcześniej
			const known = new Map((t.commands || []).filter(c => c.details).map(c => [c.id, c]));
			t.commands = result.commands.map(c => {
				const k = known.get(c.id);
				return k ? { ...c, player: k.player, origin: k.origin, originId: k.originId, units: k.units, catapultTarget: k.catapultTarget, noble: k.noble, details: true } : c;
			});
			t.incomplete = result.incomplete;
			t.checkedAt = Date.now();
		} catch (ex) {
			t.error = errorText(ex);
			throw ex;
		}
	}

	async function loadDetails(id) {
		const c = state.targets.flatMap(t => t.commands || []).find(x => x.id === id);
		if (!c) { return; }
		readDetails(await getPage(gameUrl('info_command', `&id=${c.id}&type=${c.own ? 'own' : 'other'}`)), c);
	}

	// Dane do sprawdzenia poza grą. Czasy w ms UTC. „unchecked” = cele niewczytane, żeby nie wziąć ich za cele bez ataków.
	function exportData() {
		return {
			schema: SCHEMA, version: VERSION, domain: location.hostname, world: game_data.world, by: game_data.player.name, at: Date.now(),
			targets: checked().map(t => ({
				coord: t.coord, id: t.id, checkedAt: t.checkedAt, incomplete: t.incomplete, stale: !!t.error,
				commands: t.commands.map(({ details, ...c }) => c)
			})),
			unchecked: state.targets.filter(t => !t.commands).map(t => t.coord)
		};
	}

	async function copyData() {
		const text = JSON.stringify(exportData());
		try {
			await navigator.clipboard.writeText(text);
		} catch (e) {
			const area = $('<textarea>').val(text).appendTo('body').trigger('select');
			const copied = document.execCommand('copy');
			area.remove();
			if (!copied) { fail('przeglądarka nie pozwoliła skopiować danych.'); return; }
		}
		notify(`${NAME}: skopiowano dane, cele: ${checked().length}/${state.targets.length}.`, 'SuccessMessage');
	}

	// ---------- Start ----------
	if (Date.now() - (window[NS + '_lastRun'] || 0) < 500) { return; } // gra potrafi wykonać skrót dwa razy naraz
	window[NS + '_lastRun'] = Date.now();
	if (typeof game_data === 'undefined' || !$('#content_value, #mobileContent').length) { notify(`${NAME}: uruchom skrypt w grze.`, 'ErrorMessage'); return; }
	if ($('#' + NS).length) { return; } // panel już otwarty – nie kasujemy wyników
	render();
})();
