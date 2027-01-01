/*
 * Licznik Fejków v1.1.1
 * Autor: Mavionis
 *
 * Przegląd → Rozkazy → Ataki: liczy wysłane fejki, czyli ataki z małą liczbą taranów i katapult.
 * Na innym ekranie otwiera tę stronę. Działa na komputerze i na telefonie.
 *
 * Godzinę wysłania wylicza z godziny dotarcia i czasu marszu. Gra nie przechowuje historii rozkazów,
 * więc skrypt zapisuje w przeglądarce (localStorage) numery ataków, które już widział.
 *
 * Skrypt tylko czyta stronę i niczego w grze nie zmienia. Jedyne zapytanie: prędkości jednostek
 * z serwera gry (interface.php, raz na świat).
 *
 * EN: counts the fakes you have sent (Overviews → Commands → Attacks). It only reads the page.
 */
(function () {
	'use strict';

	const VERSION = 'v1.1.1';
	const NS = 'LicznikFejkow';
	const KEEP_DAYS = 30;                // tyle dni trzymamy pojedyncze ataki; starsze zostają tylko jako liczby dzienne
	const DAY = 86400000;
	const DEFAULTS = { siegeMin: 1, siegeMax: 15, unitsMax: 1000 };
	const UNITS = ['spear', 'sword', 'axe', 'archer', 'spy', 'light', 'marcher', 'heavy', 'ram', 'catapult', 'knight', 'snob'];

	const PL = typeof game_data === 'undefined' || String(game_data.locale || 'pl').indexOf('pl') === 0;
	const tx = (pl, en) => (PL ? pl : en);   // po polsku na polskich światach, na innych po angielsku
	const NAME = tx('Licznik Fejków', 'Fake Counter');

	// ---------- Narzędzia ----------
	const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
	const notify = msg => {
		if (typeof UI !== 'undefined' && UI.ErrorMessage) { UI.ErrorMessage(esc(msg)); } else { alert(msg); }
	};
	const fmt = n => String(n).replace(/\B(?=(\d{3})+$)/g, PL ? '\u00a0' : ',');
	const storageKey = key => `${NS}_${game_data.world}_${game_data.player.id}_${key}`;
	const storageGet = key => { try { return JSON.parse(localStorage.getItem(storageKey(key))); } catch (e) { return null; } };
	const storageSet = (key, val) => { try { localStorage.setItem(storageKey(key), JSON.stringify(val)); return true; } catch (e) { return false; } };
	const pad = n => String(n).padStart(2, '0');
	// Czas gry trzymamy jako „czas serwera zapisany jak UTC” – bez przesunięć strefy przeglądarki.
	const dayKey = t => { const d = new Date(t); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`; };
	const dayLabel = k => k.split('-').reverse().join('.');

	function loadSettings() {
		const saved = storageGet('settings'), s = Object.assign({}, DEFAULTS, saved && typeof saved === 'object' ? saved : {});
		for (const k in DEFAULTS) { const v = parseInt(s[k], 10); s[k] = v > 0 && v < 1e6 ? v : DEFAULTS[k]; }
		if (s.siegeMax < s.siegeMin) { s.siegeMax = s.siegeMin; }
		return s;
	}

	// Data i godzina serwera z paska gry (#serverDate „25/11/2026”, #serverTime „12:59:00”)
	function serverNow() {
		const d = ($('#serverDate').text().match(/(\d+)\/(\d+)\/(\d+)/) || []).slice(1).map(Number);
		const t = ($('#serverTime').text().match(/(\d+):(\d+):(\d+)/) || []).slice(1).map(Number);
		if (d.length !== 3 || t.length !== 3) { throw tx('nie widzę na stronie czasu serwera.', 'the server time is not visible on this page.'); }
		return Date.UTC(d[2], d[1] - 1, d[0], t[0], t[1], t[2]);
	}

	// „Jutro” w języku świata bierzemy z tekstów samej gry („jutro o %s”)
	const TOMORROW = ((typeof lang !== 'undefined' && lang && lang['57d28d1b211fddbb7a499ead5bf23079']) || tx('jutro', 'tomorrow')).split('%')[0].trim().toLowerCase();

	// „dzisiaj o 14:59:19:896”, „jutro o 08:00:01”, „dnia 27.11. o 08:14:59:000” → czas serwera
	function parseArrival(text, now) {
		const m = text.match(/(\d{1,2}):(\d{2}):(\d{2})/);
		if (!m) { return null; }
		const n = new Date(now);
		let y = n.getUTCFullYear(), mo = n.getUTCMonth(), d = n.getUTCDate();
		const dm = text.match(/(\d{1,2})\.(\d{1,2})\.(\d{2,4})?/);
		if (dm) {
			d = Number(dm[1]); mo = Number(dm[2]) - 1;
			if (dm[3]) { y = Number(dm[3]) % 100 + 2000; } else if (mo < n.getUTCMonth() - 6) { y++; } // np. 02.01. widziane w grudniu
		} else if (TOMORROW && text.toLowerCase().includes(TOMORROW)) { d += 1; }
		const t = Date.UTC(y, mo, d, Number(m[1]), Number(m[2]), Number(m[3]));
		return !dm && t < now - 60000 ? t + DAY : t;   // atak w drodze nie mógł już dotrzeć, więc to jutro
	}

	const coordsOf = text => {
		const m = [...String(text).matchAll(/(\d{1,3})\|(\d{1,3})/g)].pop();
		return m ? { x: Number(m[1]), y: Number(m[2]) } : null;
	};

	// ---------- Prędkości jednostek (min/pole) z serwera gry, raz na świat ----------
	async function unitSpeeds() {
		const cached = storageGet('speeds');
		if (cached && cached.ram > 0) { return cached; }
		let xml = '';
		try { xml = await $.get('/interface.php?func=get_unit_info'); } catch (e) { /* komunikat niżej */ }
		const speeds = {};
		$(xml).find('config').children().each(function () {
			const v = parseFloat($(this).find('speed').first().text());
			if (v > 0) { speeds[this.nodeName] = v; }
		});
		if (!speeds.ram) { throw tx('nie udało się pobrać prędkości jednostek. Spróbuj jeszcze raz.', 'the unit speeds could not be loaded. Try again.'); }
		storageSet('speeds', speeds);
		return speeds;
	}

	// ---------- Ataki z tabeli rozkazów ----------
	// Komputer: jednostki są w wierszu rozkazu, a ich nazwy w nagłówku tabeli.
	// Telefon: jednostki są w następnym wierszu, w małej tabelce z obrazkami.
	const unitNames = cells => cells.map((i, td) => (($(td).find('img').attr('src') || '').match(/unit_([a-z]+)/) || [])[1] || '').get();   // także „unit_ram@2x.webp” na telefonie
	function readAttacks(now) {
		const table = $('#commands_table'), list = [];
		const header = unitNames(table.find('tr').first().children('th')).filter(Boolean);
		table.find('.quickedit[data-id]').each(function () {
			const label = $(this), tr = label.closest('tr'), type = tr.find('[data-command-type]').attr('data-command-type');
			if (type && type !== 'attack') { return; }
			let cells = tr.children('td.unit-item'), names = header;
			if (!cells.length) {
				const inner = tr.next().find('table').first();
				cells = inner.find('td.unit-item');
				names = unitNames(inner.find('tr').first().children('td'));
			}
			const units = {};
			cells.each((i, td) => { if (names[i]) { units[names[i]] = parseInt($(td).text().replace(/[\s.,]/g, ''), 10) || 0; } });
			const tds = tr.children('td');
			list.push({
				id: Number(label.attr('data-id')), units,
				target: coordsOf(label.find('.quickedit-label').text()),   // brak, gdy gracz zmienił nazwę rozkazu
				source: coordsOf(tds.eq(1).text()),
				arrival: parseArrival(tds.eq(2).text(), now)
			});
		});
		return list.filter(c => c.id > 0);
	}
	const siegeOf = c => (c.units.ram || 0) + (c.units.catapult || 0);
	const totalOf = c => UNITS.reduce((t, u) => t + (c.units[u] || 0), 0);

	// Godzina wysłania = dotarcie − czas marszu; null, gdy nie znamy celu
	function sentTime(c, speeds, now) {
		const slowest = Math.max(0, ...UNITS.filter(u => c.units[u] > 0).map(u => speeds[u] || 0));
		if (!c.arrival || !c.source || !c.target || !slowest) { return null; }
		return Math.min(now, c.arrival - Math.round(Math.hypot(c.source.x - c.target.x, c.source.y - c.target.y) * slowest * 60) * 1000);
	}

	// ---------- Dziennik ----------
	// log: { seen: { nr: [czas wysłania, tarany + katapulty, wszystkie jednostki] }, days: { 'RRRR-MM-DD': starsze fejki },
	//        since: od kiedy liczymy, ids i at: numery ataków w drodze i czas z poprzedniego uruchomienia,
	//        skip i from: po wyzerowaniu – pomijaj ataki o tych numerach oraz wysłane wcześniej }
	// W wersji 1.0 „seen” trzymało sam czas (same fejki) – taki wpis zawsze liczy się jako fejk.
	const isFake = (e, s) => !Array.isArray(e) || (e[1] >= s.siegeMin && e[1] <= s.siegeMax && e[2] <= s.unitsMax);
	const timeOf = e => (Array.isArray(e) ? e[0] : e);
	function loadLog(now) {
		const raw = storageGet('log'), log = raw && typeof raw === 'object' ? raw : {}, out = { seen: {}, days: {} };
		for (const k of ['since', 'at', 'from']) { out[k] = log[k] > 0 ? Number(log[k]) : k === 'since' ? now : 0; }
		for (const k of ['ids', 'skip']) { out[k] = Array.isArray(log[k]) ? log[k].filter(Number.isInteger) : []; }
		for (const [id, e] of Object.entries(log.seen || {})) {
			if (Number(id) > 0 && (Array.isArray(e) ? e.length === 3 && e.every(Number.isFinite) : Number.isFinite(e))) { out.seen[id] = e; }
		}
		for (const [k, n] of Object.entries(log.days || {})) { if (/^\d{4}-\d{2}-\d{2}$/.test(k) && Number.isInteger(n) && n > 0) { out.days[k] = n; } }
		return out;
	}
	// loaded: kiedy gra wczytała tę stronę; full: widać ataki ze wszystkich wiosek
	function updateLog(log, attacks, speeds, s, now, loaded, full) {
		// Ataku, którego nie było przy poprzednim uruchomieniu, nie wysłano wcześniej niż wtedy.
		// Numery rozkazów nie rosną po kolei, więc nic z nich nie wynika.
		const before = new Set(log.ids), skip = new Set(log.skip), flying = new Set(attacks.map(c => String(c.id)));
		attacks.forEach(c => {
			if (log.seen[c.id] !== undefined || !siegeOf(c) || skip.has(c.id)) { return; }
			const t = Math.max(sentTime(c, speeds, now) ?? now, before.has(c.id) ? 0 : Math.min(log.at, now));   // nieznany cel: liczy się od dziś
			if (t >= log.from) { log.seen[c.id] = [t, siegeOf(c), totalOf(c)]; }
		});
		if (full && loaded >= log.at) { log.ids = attacks.map(c => c.id); log.at = loaded; log.skip = log.skip.filter(id => flying.has(String(id))); }
		for (const [id, e] of Object.entries(log.seen)) {
			if (now - timeOf(e) <= KEEP_DAYS * DAY || flying.has(id) || !full) { continue; }
			if (isFake(e, s)) { const k = dayKey(timeOf(e)); log.days[k] = (log.days[k] || 0) + 1; }
			delete log.seen[id];
		}
	}
	function countsByDay(log, s) {
		const days = Object.assign({}, log.days);
		Object.values(log.seen).forEach(e => { if (isFake(e, s)) { const k = dayKey(timeOf(e)); days[k] = (days[k] || 0) + 1; } });
		return days;
	}

	// ---------- Okno ----------
	// Aktywna grupa wiosek: na komputerze pogrubiona pozycja menu, na telefonie lista rozwijana
	function activeGroup() {
		const strong = $('strong.group-menu-item').first(), opt = $('.vis_item select').first().find('option:selected');
		const clean = t => t.trim().replace(/^[>[\s]+|[<\]\s]+$/g, '');
		if (strong.length) { return { name: clean(strong.text()), all: strong.attr('data-group-id') === '0' }; }
		return opt.length ? { name: clean(opt.text()), all: /(^|group=)0(&|$)/.test(opt.val()) } : null;
	}

	// unread: ile ataków ma nieodczytane wojsko (atak zawsze ma wojsko, więc suma 0 to błąd odczytu)
	function render(s, log, attacks, now, saved, unread) {
		$('#' + NS).remove();
		$('#' + NS + '_css').remove();
		$('head').append(`<style id="${NS}_css">
			#${NS}{padding:8px;margin-bottom:10px;line-height:18px;text-align:left}
			#${NS} .head{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:baseline;gap:2px 16px;margin-bottom:6px}
			#${NS} h3{margin:0}
			#${NS} table{width:100%;margin:0 0 6px}
			#${NS} .res{table-layout:fixed}
			#${NS} .res td{padding:4px}
			#${NS} .res b{font-size:16px}
			#${NS} .g{color:#7a6a4a}
			#${NS} .warn{color:#b00000}
			#${NS} input{width:36px;text-align:center;vertical-align:middle;box-sizing:border-box}
			#${NS} input.w{width:52px}
			#${NS} input.bad{border:2px solid #b00000;outline-color:#b00000}
			#${NS} .nw{white-space:nowrap}
			#${NS} .ln{margin-bottom:6px}
			#${NS} .links a{margin-right:16px}
			#${NS} .days td{width:50%}
			@media (max-width:640px){
				#${NS},#${NS} table{font-size:14px;line-height:21px}
				#${NS}{max-width:calc(100vw - 12px);box-sizing:border-box}
				#${NS} .res tr{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:2px}
				#${NS} .res tr:first-child{display:none}
				#${NS} .res td{display:block;grid-column:span 3;box-sizing:border-box}
				#${NS} .res td:nth-child(5){grid-column:span 6}
				#${NS} .res td::before{content:attr(data-name);display:block;font-size:12px;color:#7a6a4a}
				#${NS} .res b{font-size:20px}
				#${NS} input{font-size:16px;height:36px;width:46px}
				#${NS} input.w{width:62px}
				#${NS} .set{line-height:42px}
				#${NS} .links a{display:inline-block;padding:8px 0}
			}</style>`);
		const group = activeGroup(), partial = !!group && !group.all;
		$($('#content_value').length ? '#content_value' : '#mobileContent').first().prepend(`
			<div id="${NS}" class="vis vis_item">
				<div class="head"><h3>${NAME} <small>${VERSION}</small></h3>${group ? `<span>${tx('Grupa', 'Group')}: <b>${esc(group.name)}</b></span>` : ''}</div>
				${partial ? `<div class="ln"><b class="warn">${tx('Uwaga:', 'Note:')}</b> ${tx('nowe fejki liczę tylko z tej grupy wiosek. Wybierz w grze wszystkie i uruchom skrypt jeszcze raz.', 'new fakes are counted only from this village group. Choose all villages in the game and run the script again.')}</div>` : ''}
				${unread ? `<div class="ln"><b class="warn">${tx('Uwaga:', 'Note:')}</b> ${tx(`nie umiem odczytać wojska z ${unread === 1 ? '1 ataku' : fmt(unread) + ' ataków'}, więc ${unread === 1 ? 'nie jest liczony' : 'nie są liczone'}.`, `the troops of ${fmt(unread)} ${unread === 1 ? 'attack' : 'attacks'} could not be read, so ${unread === 1 ? 'it is' : 'they are'} not counted.`)}</div>` : ''}
				${saved ? '' : `<div class="ln"><b class="warn">${tx('Uwaga:', 'Note:')}</b> ${tx('przeglądarka nie zapisała licznika, bo brakuje miejsca albo pamięć jest wyłączona.', 'the browser could not save the counter: its storage is full or turned off.')}</div>`}
				<div id="${NS}_out"></div>
				<div class="ln set">${tx('Fejk to atak, który ma', 'A fake is an attack with')} <span class="nw"><input type="text" inputmode="numeric" id="${NS}_siegeMin" value="${s.siegeMin}" aria-label="${tx('Najmniej taranów i katapult', 'Fewest rams and catapults')}"> –
					<input type="text" inputmode="numeric" id="${NS}_siegeMax" value="${s.siegeMax}" aria-label="${tx('Najwięcej taranów i katapult', 'Most rams and catapults')}"> ${tx('taranów i katapult', 'rams and catapults')}</span>
					<span class="nw">${tx('i najwyżej', 'and at most')} <input type="text" inputmode="numeric" class="w" id="${NS}_unitsMax" value="${s.unitsMax}" aria-label="${tx('Najwięcej jednostek w ataku', 'Most units in an attack')}"> ${tx('jednostek.', 'units.')}</span></div>
				<div class="ln g">${tx('Uruchamiaj raz dziennie na tym samym urządzeniu. Fejk, który dotrze, zanim skrypt go zobaczy, nie zostanie policzony.', 'Run it once a day on the same device. A fake that arrives before the script has seen it is not counted.')}</div>
				<div class="links"><a href="#" role="button" id="${NS}_daysbtn"></a> <a href="#" role="button" id="${NS}_reset">${tx('Wyzeruj licznik', 'Reset the counter')}</a> <span id="${NS}_ask"></span></div>
				<div id="${NS}_days" hidden></div>
			</div>`);

		const draw = () => {
			const days = countsByDay(log, s), today = dayKey(now), week = dayKey(now - 7 * DAY);
			const sum = keep => Object.keys(days).filter(keep).reduce((t, k) => t + days[k], 0);
			const flying = attacks.filter(c => isFake([0, siegeOf(c), totalOf(c)], s)).length;
			const first = Object.keys(days).concat(dayKey(log.since)).sort()[0];
			const cells = [
				[tx('Dzisiaj', 'Today'), days[today] || 0], [tx('Wczoraj', 'Yesterday'), days[dayKey(now - DAY)] || 0],
				[tx('Ostatnie 7 dni', 'Last 7 days'), sum(k => k > week)], [tx('W drodze', 'On the way'), flying],
				[tx('Razem', 'Total'), sum(() => true), tx('od ', 'since ') + dayLabel(first)]
			];
			$(`#${NS}_out`).html(`<table class="vis res"><tr>${cells.map(c => `<th>${c[0]}</th>`).join('')}</tr>
				<tr>${cells.map(c => `<td data-name="${c[0]}"><b>${fmt(c[1])}</b>${c[2] ? ` <span class="g nw">${c[2]}</span>` : ''}</td>`).join('')}</tr></table>`);
			const last = Object.keys(days).sort().reverse().slice(0, 14);
			$(`#${NS}_days`).html(`<table class="vis days" style="margin-top:6px"><tr><th>${tx('Dzień', 'Day')}</th><th>${tx('Wysłane fejki', 'Fakes sent')}</th></tr>${last.map(k => `<tr><td>${dayLabel(k)}</td><td>${fmt(days[k])}</td></tr>`).join('')}</table>`);
			$(`#${NS}_daysbtn`).toggle(last.length > 0);
		};
		const showDays = on => { $(`#${NS}_days`).prop('hidden', !on); $(`#${NS}_daysbtn`).text(on ? tx('Ukryj dni', 'Hide days') : tx('Pokaż dzień po dniu', 'Show day by day')); };
		draw();
		showDays(false);

		// Zmiana ustawień od razu przelicza wszystkie liczby; błędny wpis dostaje czerwoną ramkę i jest pomijany
		$('#' + NS).on('input', 'input', () => {
			const v = {}, wrong = {};
			for (const k in DEFAULTS) {
				const text = $(`#${NS}_${k}`).val().trim().replace(/[\s.,](?=\d{3}$)/, '');
				v[k] = /^\d{1,6}$/.test(text) ? Number(text) : 0;
				wrong[k] = v[k] < 1;
			}
			if (v.siegeMax < v.siegeMin) { wrong.siegeMax = true; }
			for (const k in wrong) { $(`#${NS}_${k}`).toggleClass('bad', wrong[k]); }
			if (Object.values(wrong).includes(true)) { return; }
			Object.assign(s, v);
			storageSet('settings', s);
			draw();
		});
		$(`#${NS}_daysbtn`).on('click', e => { e.preventDefault(); showDays($(`#${NS}_days`).prop('hidden')); });
		// zerowanie w dwóch kliknięciach (bez okienek przeglądarki)
		$(`#${NS}_reset`).on('click', e => {
			e.preventDefault();
			$(`#${NS}_ask`).html(`${tx('Na pewno?', 'Are you sure?')} <a href="#" role="button" id="${NS}_yes"><b>${tx('Tak, wyzeruj', 'Yes, reset')}</b></a>`);
			$(`#${NS}_yes`).on('click', ev => {
				ev.preventDefault();
				// w wybranej grupie albo na dawno otwartej stronie nie widać wszystkich ataków, więc wtedy patrzymy też na godzinę wysłania
				const clicked = serverNow(), blind = partial || performance.now() > 60000;
				const empty = { seen: {}, days: {}, since: clicked, ids: log.ids, at: log.at, from: blind ? clicked : 0, skip: [...new Set(log.skip.concat(log.ids, Object.keys(log.seen).map(Number), attacks.map(c => c.id)))] };
				if (!storageSet('log', empty)) { $(`#${NS}_ask`).text(tx('Nie udało się: przeglądarka nie zapisuje danych.', 'It did not work: the browser does not save data.')); return; }
				Object.assign(log, empty);
				$(`#${NS}_ask`).text(tx('Licznik wyzerowany.', 'The counter has been reset.'));
				draw();
			});
		});
	}

	// ---------- Start ----------
	async function main() {
		if (typeof game_data === 'undefined') { alert(NAME + ': ' + tx('uruchom skrypt w grze.', 'run the script in the game.')); return; }
		const p = new URLSearchParams(location.search);
		if (p.get('screen') !== 'overview_villages' || p.get('mode') !== 'commands' || p.get('type') !== 'attack' || p.get('page') !== '-1') {
			const t = Number(game_data.player.sitter) > 0 ? '&t=' + game_data.player.id : '';   // zastępstwo konta
			location.href = `/game.php?village=${game_data.village.id}${t}&screen=overview_villages&mode=commands&type=attack&page=-1`;
			return;
		}
		const now = serverNow(), loaded = now - Math.round(performance.now()), group = activeGroup();
		const speeds = await unitSpeeds();
		const s = loadSettings(), attacks = readAttacks(loaded), log = loadLog(now);
		const unread = attacks.filter(c => !totalOf(c)).length;
		updateLog(log, attacks, speeds, s, now, loaded, !group || group.all);   // atak bez odczytanego wojska nie jest liczony (nie ma machin), reszta tak
		render(s, log, attacks, now, storageSet('log', log), unread);
	}

	const since = Date.now() - (window[NS + '_lastRun'] || 0);
	if (since >= 0 && since < 500) { return; } // gra potrafi wykonać skrót dwa razy naraz
	window[NS + '_lastRun'] = Date.now();
	main().catch(ex => {
		notify(NAME + ': ' + (typeof ex === 'string' ? ex : tx('błąd', 'error') + ' – ' + (ex && ex.message ? ex.message : ex)));
		console.error(NAME, ex);
	});
})();
