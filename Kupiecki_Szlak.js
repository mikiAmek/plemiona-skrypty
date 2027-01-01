/*
 * Kupiecki Szlak v3.5.1
 * Autor: Mavionis
 *
 * KROK 1 – Przeglądy > Produkcja: uruchom skrypt, ustaw i kliknij „Opracuj plan”.
 *          (Na innym ekranie bez planu przenosi do Przeglądy > Produkcja ze wszystkimi wioskami.)
 *          Surowce idą z wiosek z nadmiarem albo od wybranych dawców do wiosek z brakiem lub do jednej wioski.
 * KROK 2 – „Wykonaj plan” przenosi na Rynek > Wezwij. Kliknij skrypt – wypełni formularz,
 *          a wezwanie wysyłasz SAM przyciskiem „Poproś o surowce”. Kliknij skrypt znowu – wypełni następne.
 *
 * Skrypt nigdy sam nie wysyła wezwań (1 kliknięcie = 1 wezwanie). Plan jest ważny 30 minut.
 * Zapytania do gry: Produkcja, Transporty, ekran Wezwij następnej wioski i raz prędkość świata (interface.php).
 * Ustawienia i plan są tylko w przeglądarce (localStorage), osobno dla każdego konta.
 * Działa w wersji gry na komputer i na telefonie (także w aplikacji).
 * Teksty: po polsku na polskich światach, po angielsku na pozostałych.
 */

(async function () {
	'use strict';

	const PL = typeof game_data !== 'undefined' && /^pl(?:[_-]|$)/i.test(game_data.locale || game_data.market || '');
	const tx = (pl, en) => (PL ? pl : en);

	// Komunikat działający zawsze – także gdy strona gry nie ma okienek UI (np. wersja mobilna)
	const notify = (msg, type, ms) => {
		if (typeof UI !== 'undefined' && UI[type || 'ErrorMessage']) { UI[type || 'ErrorMessage'](msg, ms || 8000); }
		else { alert(String(msg).replace(/<br>/g, '\n').replace(/<[^>]+>/g, '')); }
	};
	if (typeof game_data === 'undefined' || typeof jQuery === 'undefined') {
		notify('Kupiecki Szlak: uruchom skrypt w grze. / Merchant Route: run the script in the game.');
		return;
	}

	const NAME = tx('Kupiecki Szlak', 'Merchant Route (Kupiecki Szlak)');
	const VERSION = 'v3.5.1';
	const NS = 'Zbieracz_Surowcow'; // wewnętrzny klucz zapisu – bez zmian, żeby ustawienia graczy się nie skasowały
	const MERCHANT_CAPACITY = 1000;
	const PLAN_TTL = 30 * 60 * 1000;
	const RES_NAMES = [tx('Drewno', 'Wood'), tx('Glina', 'Clay'), tx('Żelazo', 'Iron')];
	const RES_CLASSES = ['wood', 'stone', 'iron'];

	const DEFAULTS = {
		// 1. Dawcy
		useDonors: false,             // false – bez dawców, tylko wyrównywanie nadwyżek między wioskami
		donorByStorage: true,        // kryterium: pojemność spichlerza
		donorMinCapacity: 400000,    //   od tej pojemności (400 000 = poziom 30)
		donorByPoints: false,        // kryterium: punkty wioski
		donorMinPoints: 9000,        //   od tej liczby punktów
		donorMatch: 'all',           // 'all' – wszystkie zaznaczone kryteria, 'any' – dowolne z nich
		donorKeep: [0, 0, 0],        // ile zostaje w dawcy (0 = opróżnij do zera)
		// 2. Odbiorcy
		mode: 'single',              // 'single' – do jednej wioski, 'spread' – do pozostałych wiosek
		targetId: '',                // wioska docelowa w trybie 'single'
		fillTo: [0, 0, 0],           // uzupełniaj do
		fillToMode: 'avg',           // 'avg' – średnia, 'full' – do pełna (obie aktualizowane same), 'manual' – wpisane ręcznie
		priorityAuto: true,          // minimum = połowa „Uzupełniaj do”
		priorityLevel: [0, 0, 0],    // gdy zabraknie surowców, najpierw każdemu po tyle (0 = bez minimum)
		fillPercent: 95,             // maks. zapełnienie spichlerza: nikt nie dostanie więcej, a wioska ponad próg oddaje nadwyżkę
		// 3. Ochrona – w każdej wiosce zawsze zostaje
		reserve: [0, 0, 0],          // surowce, poniżej których nie zejdzie żadna wioska poza dawcami
		tradersSafeguard: 0,         // wolni kupcy – w każdej wiosce, także w dawcach
		// 4. Transporty
		minTransport: 0,             // pomijaj transporty mniejsze niż tyle surowców łącznie
		countIncoming: true,         // doliczaj surowce już jadące do odbiorcy
		useRelays: false,            // szybsze dostawy przez pośredników (więcej wezwań)
		maxDistance: 0               // maks. odległość, 0 = bez limitu
	};

	// ---------- Pomocnicze ----------

	const toNumber = text => Number(String(text).replace(/\D/g, '')) || 0;
	const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
	const fmt = n => Number(n).toLocaleString(tx('pl-PL', 'en-GB'));
	// Kupiec: 6 minut na pole podzielone przez prędkość świata; null = prędkość nieznana, wtedy pokazujemy same pola
	let minPerField = null;
	const travelTime = d => {
		const sec = Math.round(d * minPerField * 60), two = n => String(n).padStart(2, '0');
		return `${Math.floor(sec / 3600)}:${two(Math.floor(sec / 60) % 60)}:${two(sec % 60)}`;
	};
	const oneDecimal = n => String(Math.round(n * 10) / 10).replace('.', tx(',', '.'));
	// odmiana: 1 wioska, 2 wioski, 5 wiosek, 22 wioski
	const plural = (n, one, few, many) => (n === 1 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? few : many);
	const villagesWord = n => tx(plural(n, 'wioska', 'wioski', 'wiosek'), n === 1 ? 'village' : 'villages');
	const fieldsWord = d => { const n = Math.round(d * 10) / 10; return tx(Number.isInteger(n) ? plural(n, 'pole', 'pola', 'pól') : 'pola', n === 1 ? 'field' : 'fields'); };
	const fieldsText = d => `${oneDecimal(d)} ${fieldsWord(d)}` + (minPerField ? ` (${travelTime(d)})` : '');


	const sitterParam = () =>
		(game_data.player.sitter && game_data.player.sitter !== '0') ? '&t=' + game_data.player.id : '';

	// Zapis w przeglądarce osobno dla każdego konta (także przy zastępstwie),
	// żeby ustawienia i plan jednego konta nie nadpisywały drugiego.
	const storageKey = key => NS + '_' + game_data.player.id + '_' + key;
	function storageGet(key) {
		try { return JSON.parse(localStorage.getItem(storageKey(key))); } catch (e) { return null; }
	}
	function storageSet(key, value) {
		try { localStorage.setItem(storageKey(key), JSON.stringify(value)); } catch (e) { /* brak dostępu */ }
	}
	function storageRemove(key) {
		try { localStorage.removeItem(storageKey(key)); } catch (e) { /* brak dostępu */ }
	}

	// Prędkość świata nie zmienia się, więc pobieramy ją z gry raz i zapamiętujemy
	async function loadSpeed() {
		let speed = Number(storageGet('predkosc'));
		if (!(speed > 0)) {
			try {
				speed = Number($(await $.ajax({ url: '/interface.php?func=get_config', dataType: 'xml', timeout: 5000 })).find('config > speed').text());
				if (speed > 0) { storageSet('predkosc', speed); }
			} catch (ex) { speed = 0; }
		}
		if (speed > 0) { minPerField = 6 / speed; }
	}

	// ---------- Ustawienia ----------

	function loadSettings() {
		// Ustawienia wyłącznie z panelu (zapisane w przeglądarce) – bez konfiguracji w kodzie
		const settings = JSON.parse(JSON.stringify(DEFAULTS));
		const saved = storageGet('settings') || {};
		for (const key of Object.keys(saved)) {
			if (!(key in DEFAULTS)) { continue; }
			if (typeof saved[key] !== typeof DEFAULTS[key]) { continue; }
			if (Array.isArray(DEFAULTS[key]) && (!Array.isArray(saved[key]) || saved[key].length !== 3)) { continue; }
			if (Array.isArray(saved[key]) && !saved[key].every(n => Number.isFinite(n) && n >= 0)) { continue; }
			if (typeof saved[key] === 'number' && !(Number.isFinite(saved[key]) && saved[key] >= 0)) { continue; }
			settings[key] = saved[key];
		}
		return settings;
	}

	const load = url => $.ajax({ url, dataType: 'html', timeout: 30000 });

	// ---------- Dane wiosek (Przeglądy > Produkcja) ----------

	// Przeglądy i ekran Wezwij mogą wymagać Konta Premium – podpowiedź tylko, gdy Premium jest nieaktywne
	function premiumHint() {
		const p = game_data.features && game_data.features.Premium;
		return (p && p.possible && !p.active) ? tx(' Ten widok wymaga Konta Premium.', ' This page requires a Premium Account.') : '';
	}

	const villageName = link => { const label = $(link).find('.quickedit-label'); return (label.attr('data-text') || label.text()).trim(); };

	// Wersja na telefon: każda wioska w osobnej ramce zamiast wiersza tabeli
	function parseMobileProduction(page) {
		return page.find('.overview-container-item').get().map(box => {
			const tile = $(box), link = tile.find('.quickedit-vn')[0];
			const coords = (tile.find('.quickedit-label').text().match(/\d{1,3}\|\d{1,3}/g) || []).pop();
			if (!link || !coords) { return null; }
			const [x, y] = coords.split('|').map(Number);
			return {
				id: String(link.dataset.id),
				name: villageName(link),
				points: toNumber(tile.find('.overview_tile_header').children('span').last().text()),
				coords: { x, y },
				resources: RES_CLASSES.map(cls => toNumber(tile.find('.resource-row .res.m' + cls + ', .resource-row .res.' + cls).first().text())),
				capacity: toNumber(tile.find('.icon.ressources').parent().text()),
				tradersFree: toNumber(tile.find('.trader_img').parent().text().split('/')[0])
			};
		}).filter(Boolean);
	}

	function parseProduction(html, allowEmpty) {
		const page = $('<div>').append($.parseHTML(html));
		const table = page.find('#production_table')[0];
		const mobile = table ? [] : parseMobileProduction(page);
		if (mobile.length) { return mobile; }
		if (!table) { throw tx('Nie odczytałem Produkcji. Odśwież stronę i sprawdź, czy jesteś zalogowany.', 'Could not read the Production overview. Reload the page and check that you are logged in.') + premiumHint(); }

		const villages = [];
		for (let i = 1; i < table.rows.length; i++) {
			const row = table.rows[i];
			if (row.cells.length < 6) { continue; }
			const link = $(row.cells[1]).find('.quickedit-vn')[0];
			const coordsMatch = $(row.cells[1]).text().match(/\d{1,3}\|\d{1,3}/g);
			if (!link || !coordsMatch) { continue; }

			const [x, y] = coordsMatch[coordsMatch.length - 1].split('|').map(Number);
			// Surowce: trzy liczby z tekstu komórki (jak w Dysponencie), np. "753 77 1.065".
			// Gdy tekst nie da trzech liczb – zapasowo po znacznikach .res.wood/.stone/.iron.
			const resText = $(row.cells[3]).text().trim().split(/\s+/).filter(t => /\d/.test(t));
			const resources = resText.length === 3
				? resText.map(toNumber)
				: RES_CLASSES.map(cls => toNumber($(row.cells[3]).find('.res.' + cls + ', .' + cls).first().text()));
			const capacity = toNumber($(row.cells[4]).text());
			const traders = $(row.cells[5]).text().split('/').map(toNumber);

			villages.push({
				id: String(link.dataset.id),
				name: villageName(link),
				points: toNumber($(row.cells[2]).text()),
				coords: { x, y },
				resources,
				capacity,
				tradersFree: traders[0] || 0
			});
		}
		if (!villages.length && !allowEmpty) { throw tx('Nie znalazłem żadnej wioski w Produkcji.', 'No villages found in the Production overview.'); }
		return villages;
	}

	// Przeglądy > Transporty > Przychodzące: surowce w drodze, zsumowane wg wioski docelowej
	function parseIncoming(html) {
		const incoming = {};
		const table = $('<div>').append($.parseHTML(html)).find('#trades_table')[0];
		if (!table) { return { incoming, count: 0, unknown: 0 }; } // brak tabeli = brak transportów w drodze

		let count = 0;
		let unknown = 0;
		for (let i = 1; i < table.rows.length; i++) {
			const cells = table.rows[i].cells;
			// komputer: osobne kolumny; telefon: 6 kolumn, w czwartej wioska pochodzenia, a pod nią docelowa
			const mobile = cells.length === 6;
			if (!mobile && cells.length < 9) { continue; } // wiersz sumy / nagłówek
			const link = mobile ? $(cells[3]).find('a[href*="id="]').last()[0] : $(cells[4]).find('a[href*="id="]')[0];
			if (!link) { continue; }
			const id = String(new URL(link.href, location.origin).searchParams.get('id'));
			if (!incoming[id]) { incoming[id] = [0, 0, 0]; }

			$(cells[mobile ? 5 : 8]).find('.nowrap').each(function () {
				const icon = $(this).find('.icon.header, .icon.mheader')[0];
				if (!icon) { return; }
				let index = RES_CLASSES.findIndex(cls => icon.classList.contains(cls));
				if (index === -1) { index = RES_NAMES.indexOf(icon.title); } // jak w Dysponencie: po tytule ikony
				if (index === -1) { unknown++; return; }
				incoming[id][index] += toNumber($(this).text());
			});
			count++;
		}
		return { incoming, count, unknown };
	}

	async function fetchVillages() {
		const html = await load('/game.php?screen=overview_villages&mode=prod&group=0&page=-1' + sitterParam());
		const villages = parseProduction(html);

		// Pobierane zawsze – checkbox w panelu decyduje tylko, czy są liczone.
		// Błąd odczytu nie blokuje skryptu, ale jest wyraźnie pokazany w panelu.
		let incoming = {};
		villages.incomingCount = 0;
		villages.incomingWarning = '';
		try {
			const inc = await load('/game.php?screen=overview_villages&mode=trader&type=inc&group=0&page=-1' + sitterParam());
			const parsed = parseIncoming(inc);
			incoming = parsed.incoming;
			villages.incomingCount = parsed.count;
			if (parsed.unknown) { villages.incomingWarning = tx('nie odczytałem części surowców w drodze', 'some incoming resources could not be read'); }
		} catch (ex) {
			villages.incomingWarning = tx('nie odczytałem surowców w drodze, więc NIE są liczone', 'incoming resources could not be read, so they are NOT counted');
		}
		for (const v of villages) { v.incoming = incoming[v.id] || [0, 0, 0]; }
		return villages;
	}

	// ---------- Planowanie ----------

	// Zwraca funkcję sprawdzającą, czy wioska jest dawcą wg zaznaczonych kryteriów.
	function donorTest(settings) {
		if (!settings.useDonors) { return () => false; }
		const checks = [];
		if (settings.donorByStorage) {
			checks.push(v => v.capacity >= settings.donorMinCapacity);
		}
		if (settings.donorByPoints) {
			checks.push(v => v.points >= settings.donorMinPoints);
		}
		if (!checks.length) { return () => false; }
		return settings.donorMatch === 'any'
			? v => checks.some(c => c(v))
			: v => checks.every(c => c(v));
	}

	// bez dawców surowce zawsze idą do wszystkich wiosek z brakiem; wybór gracza z trybu „z dawców” zostaje zapamiętany
	const effective = s => (s.useDonors ? s : Object.assign({}, s, { mode: 'spread' }));
	const hasCriteria = s => s.donorByStorage || s.donorByPoints;



	function createPlan(villages, settings) {
		if (settings.useDonors && !hasCriteria(settings)) {
			throw tx('Zaznacz spichlerz albo punkty dawcy.', 'Tick Warehouse or points for the donors.');
		}
		if (!settings.fillTo.some(x => x > 0)) {
			throw tx('Wpisz, do ilu uzupełniać, albo kliknij „średnia”.', 'Enter how much to fill up to, or click “average”.');
		}
		settings = effective(settings);
		const isDonor = donorTest(settings);
		if (settings.mode === 'spread' && villages.every(isDonor)) {
			throw tx('Wszystkie wioski są dawcami, więc nie ma komu wysłać. Podnieś próg dawcy.', 'All villages are donors, so there is nowhere to send. Raise the donor limit.');
		}
		const reserve = settings.reserve || [0, 0, 0];
		const byId = Object.fromEntries(villages.map(v => [v.id, v]));
		const inRange = (a, b) => settings.maxDistance <= 0 || distance(a.coords, b.coords) <= settings.maxDistance + 1e-9;
		const sum3 = a => a[0] + a[1] + a[2];

		// Stan każdej wioski w trakcie planowania
		const state = Object.fromEntries(villages.map(v => [v.id, {
			present: v.resources.slice(),                                   // surowce po wysyłkach z planu
			traders: Math.max(0, v.tradersFree - settings.tradersSafeguard), // kupcy do użycia
			relayed: [0, 0, 0]                                               // surowce, które wioska dostanie jako pośrednik
		}]));
		const tradersFor = amounts => Math.ceil(sum3(amounts) / MERCHANT_CAPACITY);

		// Próg przepełnienia (0 = wyłączony): powyżej niego wioska oddaje nadwyżkę
		// i nikt nie zostanie dopełniony ponad ten próg.
		// Jeden próg (jak w Dysponencie): nikt nie jest dopełniany ponad % spichlerza,
		// a wioska zapełniona ponad ten % oddaje nadwyżkę. Przy 100% ochrona nic nie robi.
		const overflowAt = v => settings.fillPercent < 100 ? Math.floor(v.capacity * settings.fillPercent / 100) : Infinity;

		// Cel: „Uzupełniaj do”, ale nigdy ponad maks. zapełnienie spichlerza (ochrona przed przelaniem)
		const targetLevel = v => [0, 1, 2].map(i =>
			Math.min(settings.fillTo[i], Math.floor(v.capacity * settings.fillPercent / 100), overflowAt(v)));

		let receivers;
		if (settings.mode === 'single') {
			const target = byId[String(settings.targetId)];
			if (!target) { throw tx('Wybierz wioskę, do której mają iść surowce.', 'Choose the village that should get the resources.'); }
			receivers = [{ village: target, level: targetLevel(target) }];
		} else {
			receivers = villages.filter(v => !isDonor(v)).map(v => ({ village: v, level: targetLevel(v) }));
		}

		const donors = villages.filter(isDonor);
		const spare = Object.fromEntries(donors.map(v => [v.id, v.resources.map((r, i) => Math.max(0, r - settings.donorKeep[i]))]));

		// Surowce w drodze liczą się do wioski docelowej
		const incomingOf = v => settings.countIncoming ? v.incoming : [0, 0, 0];

		// Źródła surowców:
		//  priorytet 0 – dawcy: oddają wszystko ponad „Zostaw w dawcy”,
		//  priorytet 1 – pozostałe wioski: w trybie „rozdziel” nadwyżka ponad cel, w obu trybach
		//                nadwyżka ponad próg zapełnienia. Nigdy poniżej „W każdej wiosce zawsze zostaje”.
		// Wioska nie oddaje więcej, niż fizycznie ma.
		const sources = donors.map(v => ({ v, prio: 0 }));
		const targetId = settings.mode === 'single' ? String(settings.targetId) : null;
		for (const v of villages) {
			if (isDonor(v) || v.id === targetId) { continue; }
			const inc = incomingOf(v);
			const lvl = targetLevel(v);
			const floor = [0, 1, 2].map(i => {
				let f = settings.mode === 'spread' ? lvl[i] : Infinity;
				f = Math.min(f, overflowAt(v));
				return f === Infinity ? f : Math.max(f, reserve[i]);
			});
			const surplus = [0, 1, 2].map(i => floor[i] === Infinity ? 0
				: Math.max(0, Math.min(v.resources[i] - reserve[i], v.resources[i] + inc[i] - floor[i])));
			if (sum3(surplus) > 0) {
				spare[v.id] = surplus;
				sources.push({ v, prio: 1 });
			}
		}

		// Zabezpieczenie (0 = wyłączone): najpierw każdy odbiorca do minimum, dopiero potem do celu
		const priority = settings.priorityLevel || [0, 0, 0];
		const passes = priority.some(x => x > 0)
			? [r => [0, 1, 2].map(i => priority[i] > 0 ? Math.min(priority[i], r.level[i]) : 0), r => r.level]
			: [r => r.level];

		const delivered = {}; // ile zaplanowano już dla odbiorcy
		const need = (r, levelFn) => {
			const lvl = levelFn(r);
			const got = delivered[r.village.id] || [0, 0, 0];
			// surowce w drodze, nawet gdy gracz ich nie liczy, muszą się zmieścić w spichlerzu
			const room = Math.floor(r.village.capacity * settings.fillPercent / 100);
			return [0, 1, 2].map(i => Math.max(0, Math.min(lvl[i] - incomingOf(r.village)[i], room - r.village.incoming[i]) - r.village.resources[i] - got[i]));
		};

		// 1) Transporty bezpośrednie: źródło -> odbiorca; dawcy przed nadwyżkami, w ramach grupy najbliżsi
		let transports = [];
		const routes = {};   // jedna trasa = jeden transport, także gdy uzupełniamy ją w dwóch przebiegach
		for (const levelFn of passes) {
			// w każdym przebiegu najpierw odbiorcy z największym brakiem
			const ordered = receivers.slice().sort((a, b) => sum3(need(b, levelFn)) - sum3(need(a, levelFn)));
			for (const receiver of ordered) {
				const lack = need(receiver, levelFn);
				if (sum3(lack) <= 0) { continue; }
				const dists = new Map(sources.map(({ v }) => [v.id, distance(v.coords, receiver.village.coords)]));
				const dist = v => dists.get(v.id);
				// przy wyrównywaniu najpierw wioski, które mają najwięcej potrzebnego surowca (co 25% spichlerza), a z podobnych najbliższe;
				// od dawców zawsze najbliższe
				const fullness = Object.fromEntries(sources.map(({ v }) => [v.id, settings.useDonors ? 0 : Math.floor(4 * Math.max(...[0, 1, 2].map(i => lack[i] > 0 ? state[v.id].present[i] / v.capacity : 0)))]));
				const candidates = sources
					.filter(src => src.v.id !== receiver.village.id && inRange(src.v, receiver.village))
					.sort((a, b) => a.prio - b.prio || fullness[b.v.id] - fullness[a.v.id] || dist(a.v) - dist(b.v))
					.map(src => src.v);

				for (const d of candidates) {
					if (sum3(lack) <= 0) { break; }
					const st = state[d.id];
					// Gdy kupców nie starcza na całość, każdy surowiec dostaje tę samą część ładowności,
					// żeby najbliższe źródło nie wysyłało samego drewna (a glina i żelazo z dalszych wiosek)
					const want = [0, 1, 2].map(i => Math.min(lack[i], spare[d.id][i]));
					const key = d.id + '>' + receiver.village.id;
					const before = routes[key] ? routes[key].amounts : [0, 0, 0];
					const carry = (st.traders + tradersFor(before)) * MERCHANT_CAPACITY - sum3(before);   // także wolne miejsce u kupców już na tej trasie
					const ratio = Math.min(1, carry / Math.max(1, sum3(want)));
					const amounts = want.map(w => Math.floor(w * ratio));
					if (sum3(amounts) <= 0) { continue; }
					if (sum3(before) + sum3(amounts) < settings.minTransport) { continue; } // za mały transport – pomijamy

					const got = delivered[receiver.village.id] || (delivered[receiver.village.id] = [0, 0, 0]);
					for (let i = 0; i < 3; i++) {
						lack[i] -= amounts[i];
						got[i] += amounts[i];
						spare[d.id][i] -= amounts[i];
						st.present[i] -= amounts[i];
					}
					const total = before.map((n, i) => n + amounts[i]);
					st.traders -= tradersFor(total) - tradersFor(before);
					if (routes[key]) { routes[key].amounts = total; }
					else { transports.push(routes[key] = { origin: d.id, destination: receiver.village.id, amounts: total, relay: false }); }
				}
			}
		}

		// 2) Pośrednicy: zamiast D ------> R robimy P -> R (szybko) oraz D -> P (uzupełnienie P).
		//    Pośrednik jest użyty tylko, gdy obie trasy są krótsze od trasy bezpośredniej.
		if (settings.useRelays) {
			transports.sort((a, b) =>
				distance(byId[b.origin].coords, byId[b.destination].coords) -
				distance(byId[a.origin].coords, byId[a.destination].coords));

			const result = [];
			for (const t of transports) {
				const D = byId[t.origin];
				const R = byId[t.destination];
				const direct = distance(D.coords, R.coords);
				const needTraders = tradersFor(t.amounts);

				let best = null;
				let bestDist = direct;
				for (const P of villages) {
					if (P.id === D.id || P.id === R.id) { continue; }
					const legs = Math.max(distance(D.coords, P.coords), distance(P.coords, R.coords));
					if (legs >= bestDist) { continue; }
					if (!inRange(D, P) || !inRange(P, R)) { continue; }
					const st = state[P.id];
					if (st.traders < needTraders) { continue; }
					// pośrednik pożycza tylko to, co ma ponad swój cel, i musi mieć miejsce, nawet gdyby jego wysyłka nie poszła
					const lvl = targetLevel(P), got = delivered[P.id] || [0, 0, 0];
					const floor = i => (isDonor(P) ? settings.donorKeep[i] : Math.max(reserve[i], settings.mode === 'spread' ? lvl[i] : 0));
					const canLend = [0, 1, 2].every(i => t.amounts[i] === 0 || (st.present[i] - floor(i) >= t.amounts[i] &&
						P.resources[i] + P.incoming[i] + got[i] + st.relayed[i] + t.amounts[i] <= P.capacity * settings.fillPercent / 100));
					if (!canLend) { continue; }
					best = P;
					bestDist = legs;
				}

				if (!best) { result.push(t); continue; }

				const st = state[best.id];
				for (let i = 0; i < 3; i++) { st.present[i] -= t.amounts[i]; st.relayed[i] += t.amounts[i]; } // pożycza teraz, odzyska z uzupełnienia
				st.traders -= needTraders;
				result.push({ origin: best.id, destination: R.id, amounts: t.amounts.slice(), relay: true });
				result.push({ origin: D.id, destination: best.id, amounts: t.amounts.slice(), relay: true });
			}
			transports = result;
		}

		// 3) Scalenie transportów na tej samej trasie i grupowanie w wezwania wg wioski docelowej
		const merged = {};
		for (const t of transports) {
			const key = t.origin + '>' + t.destination;
			if (!merged[key]) { merged[key] = { origin: t.origin, destination: t.destination, amounts: [0, 0, 0], relay: false }; }
			for (let i = 0; i < 3; i++) { merged[key].amounts[i] += t.amounts[i]; }
			merged[key].relay = merged[key].relay || t.relay;
		}

		const summons = {};
		for (const t of Object.values(merged)) {
			if (!summons[t.destination]) { summons[t.destination] = { destination: t.destination, transports: [] }; }
			summons[t.destination].transports.push({ origin: t.origin, amounts: t.amounts, relay: t.relay });
		}
		const total = x => x.transports.reduce((t, tr) => t + sum3(tr.amounts), 0);
		// Gdy gracz nie ustawił własnego minimum, pomijamy wezwania drobne: poniżej ładunku jednego kupca i poniżej 5% spichlerza celu
		// (na młodym koncie z małymi spichlerzami kilkaset surowców to już prawdziwa dostawa)
		const tiny = x => total(x) < Math.min(MERCHANT_CAPACITY, ((byId[String(x.destination)] || {}).capacity || 0) * 0.05);
		const worth = x => settings.minTransport > 0 || !tiny(x) || x.transports.some(tr => tr.relay);
		// Najpierw wioski, które dostają najwięcej
		return Object.values(summons).filter(worth).sort((a, b) => total(b) - total(a) || Number(a.destination) - Number(b.destination));
	}

	// Ile ma zostać w wiosce źródłowej przy wypełnianiu wezwania (stan mógł się zmienić po opracowaniu planu)
	function planGuard(villages, settings) {
		const s = effective(settings), isDonor = donorTest(s);
		return { traders: s.tradersSafeguard || 0, reserve: (s.reserve || [0, 0, 0]).slice(), donorKeep: s.donorKeep.slice(), donors: villages.filter(isDonor).map(v => String(v.id)) };
	}
	const isGuard = g => g === undefined || (!!g && Number.isFinite(g.traders) && g.traders >= 0 && isAmounts(g.reserve) && isAmounts(g.donorKeep) && Array.isArray(g.donors));

	function savePlan(summons, guard) {
		storageSet('plan', { timestamp: Date.now(), summons, guard });
		if (!storageGet('plan')) { throw tx('Brak miejsca w pamięci przeglądarki, więc nie zapisałem planu.', 'No space left in the browser storage, so the plan was not saved.'); }
	}

	const isAmounts = a => Array.isArray(a) && a.length === 3 && a.every(n => Number.isFinite(n) && n >= 0);
	const isSent = c => !!c && !!c.id && isAmounts(c.amounts) && isAmounts(c.resources) && Number.isFinite(c.traders);
	const isPlan = p => !!p && isGuard(p.guard) && (p.touched === undefined || Number.isFinite(p.touched)) && (p.sent === undefined || (Array.isArray(p.sent) && p.sent.length > 0 && p.sent.every(isSent))) && Number.isFinite(p.timestamp) && Array.isArray(p.summons) && p.summons.length > 0 &&
		p.summons.every(x => x && x.destination && Array.isArray(x.transports) && x.transports.length && x.transports.every(t => t && t.origin && isAmounts(t.amounts)));
	let planExpired = false;
	function loadPlan() {
		const plan = storageGet('plan');
		if (!isPlan(plan)) { return null; }
		const age = Date.now() - Math.max(plan.timestamp, plan.touched || 0);   // 30 minut od ostatniego wezwania
		if (age > PLAN_TTL || age < -60000) {
			storageRemove('plan');
			planExpired = true;
			return null;
		}
		return plan;
	}
	const noPlanMessage = () => NAME + ': ' + (planExpired
		? tx('plan wygasł (jest ważny 30 minut od ostatniego wezwania). Opracuj nowy w Przeglądy > Produkcja.', 'the plan has expired (it is valid for 30 minutes after the last request). Create a new one in Overviews > Production.')
		: tx('nie ma planu. Uruchom skrypt w Przeglądy > Produkcja.', 'there is no plan. Run the script in Overviews > Production.'));
	const errorText = ex => (typeof ex === 'string' ? ex : ex instanceof Error ? ex.message : tx('gra nie odpowiedziała. Spróbuj ponownie.', 'the game did not respond. Try again.'));

	function callUrl(plan) {
		let url = '/game.php?village=' + plan.summons[0].destination + '&screen=market&mode=call&group=0&page=-1' + sitterParam();
		return url;
	}

	// ---------- Panel w Przeglądzie produkcji ----------

	const isMobile = () => !!window.mobile || !$('#content_value').length;
	const resIcon = (cls, text = '') => (isMobile() ? `<span class="icon mheader ${cls}"> </span>${text}` : `<span class="res ${cls}" style="padding-left:18px">${text}</span>`);
	function resInputs(prefix, values) {
		return RES_CLASSES.map((cls, i) =>
			`<span class="${NS}_in">${resIcon(cls)}<input id="${NS}_${prefix}_${i}" type="number" min="0" style="width:75px" value="${values[i]}"></span> `
		).join('');
	}

	const warningHtml = v => (v.incomingWarning ? `<br><b style="color:#c00">${tx('Uwaga', 'Warning')}: ${v.incomingWarning}.</b>` : '');
	const panelState = { fillToMode: () => 'manual' };

	// Wartości „Uzupełniaj do” liczone z aktualnych danych dla trybów automatycznych
	const autoFillTo = (villages, mode, countIncoming = true) => {
		if (mode === 'avg') {
			return [0, 1, 2].map(i => Math.floor(villages.reduce((t, v) => t + v.resources[i] + (countIncoming ? v.incoming[i] : 0), 0) / villages.length));
		}
		const max = Math.max(...villages.map(v => v.capacity));
		return [max, max, max];
	};

	function renderPanel(villages, settings) {
		$('#' + NS).remove();

		const caps = villages.map(v => v.capacity);
		// „Średnia” i „do pełna” są przeliczane przy każdym otwarciu; liczby wpisane ręcznie zostają.
		// Pierwsze uruchomienie (same zera): od razu średnia albo „do pełna”, żeby cel nigdy nie był pusty.
		if (!settings.fillTo.some(x => x > 0)) { settings.fillToMode = effective(settings).mode === 'single' ? 'full' : 'avg'; }
		if (settings.fillToMode === 'avg' || settings.fillToMode === 'full') {
			settings.fillTo = autoFillTo(villages, settings.fillToMode, settings.countIncoming);
		}
		panelState.fillToMode = () => settings.fillToMode; // do czasu podpięcia przycisków
		const avg = autoFillTo(villages, 'avg', settings.countIncoming);
		const esc = t => $('<div>').text(t).html();

		const targetOptions = villages
			.slice()
			.sort((a, b) => a.name.localeCompare(b.name))
			.map(v => `<option value="${v.id}" ${v.id === String(settings.targetId) ? 'selected' : ''}>${esc(v.name)} (${v.coords.x}|${v.coords.y})</option>`)
			.join('');
		const chk = (id, on) => `<input type="checkbox" id="${NS}_${id}" ${on ? 'checked' : ''}>`;
		const numIn = (id, val, w) => `<input id="${NS}_${id}" type="number" min="0" style="width:${w || 75}px" value="${val}">`;

		const html = `
		<div id="${NS}" class="vis vis_item" style="margin-bottom:10px;padding:8px">
			<style>#${NS} label{display:inline;margin:0;float:none}#${NS} input,#${NS} select{vertical-align:middle}
				@media (max-width:640px){
					#${NS}{max-width:calc(100vw - 14px);box-sizing:border-box;padding:6px!important;overflow-wrap:anywhere}
					#${NS},#${NS} table.vis td,#${NS} table.vis th{font-size:13px;line-height:18px}
					#${NS} table.vis td,#${NS} table.vis th{padding:3px 4px;height:auto}
					#${NS} small{font-size:12px}
					#${NS}_settings table.vis td:first-child{width:74px!important}
					#${NS} input[type=text],#${NS} input[type=number]{box-sizing:border-box;width:56px!important;height:28px;min-height:0;margin:1px 0;padding:0 3px;font-size:14px}
					#${NS} #${NS}_far_h,#${NS} #${NS}_far_min{width:34px!important}
					#${NS} input::-webkit-inner-spin-button{-webkit-appearance:none;margin:0}
					#${NS} input[type=radio],#${NS} input[type=checkbox]{width:18px;height:18px;min-width:0;margin:0 4px 0 0}
					#${NS} select{max-width:100%;font-size:14px}
					#${NS}_settings table.vis{table-layout:fixed}
					#${NS}_targetId{width:100%}
					#${NS} label{display:inline-block}
					#${NS} h3{font-size:16px}
					#${NS}_toggleSettings{white-space:nowrap}
					#${NS} .${NS}_in{white-space:nowrap}
					#${NS}_planBox{max-height:none!important}
					#${NS}_planBox td,#${NS}_planBox th+th{white-space:nowrap}
					#${NS}_planBox tr>:first-child{white-space:normal;padding-left:6px!important}
				}</style>
			<h3 style="margin:0 0 6px 0">${NAME} <small>${VERSION}</small>
				<a href="#" id="${NS}_toggleSettings" style="font-size:11px;font-weight:normal;margin-left:10px">${tx('Ukryj ustawienia', 'Hide settings')}</a></h3>
			<p style="margin:0 0 8px 0">${tx('Wiosek', 'Villages')}: <b>${villages.length}</b>, ${tx('spichlerze', 'Warehouses')}: ${fmt(Math.min(...caps))} – ${fmt(Math.max(...caps))},
			${tx('transportów w drodze', 'incoming transports')}: <b id="${NS}_incomingCount">${villages.incomingCount}</b>.
			<span id="${NS}_incomingWarning">${warningHtml(villages)}</span></p>
			<div id="${NS}_settings">
			<table class="vis" style="width:100%">
				<tr><td style="width:190px">${tx('Skąd brać', 'Take from')}</td>
					<td><label><input type="radio" name="${NS}_useDonors" value="0" ${!settings.useDonors ? 'checked' : ''}> <b>${tx('wyrównaj wioski', 'balance villages')}</b> <small>(${tx('kto ma nadmiar, oddaje', 'those with a surplus give')})</small></label> &nbsp;
					<label><input type="radio" name="${NS}_useDonors" value="1" ${settings.useDonors ? 'checked' : ''}> <b>${tx('z dawców', 'donors')}</b> <small>(${tx('wybrane wioski oddają', 'chosen villages give')})</small></label></td></tr>
				<tr class="${NS}_donorRow"><td>${tx('Kto jest dawcą', 'Donors')}</td>
					<td><label>${chk('donorByStorage', settings.donorByStorage)} ${tx('spichlerz od', 'Warehouse from')}</label> ${numIn('donorMinCapacity', settings.donorMinCapacity, 70)}
					<select id="${NS}_donorMatch">
						<option value="all" ${settings.donorMatch !== 'any' ? 'selected' : ''}>${tx('i', 'and')}</option>
						<option value="any" ${settings.donorMatch === 'any' ? 'selected' : ''}>${tx('lub', 'or')}</option>
					</select>
					<label>${chk('donorByPoints', settings.donorByPoints)} ${tx('punkty od', 'points from')}</label> ${numIn('donorMinPoints', settings.donorMinPoints, 60)}
					<b id="${NS}_donorCount"></b></td></tr>
				<tr class="${NS}_donorRow"><td>${tx('Zostaw w dawcy', 'Leave in donors')}</td>
					<td>${resInputs('donorKeep', settings.donorKeep)}</td></tr>
				<tr class="${NS}_donorRow"><td>${tx('Dokąd', 'Send to')}</td>
					<td><label><input type="radio" name="${NS}_mode" value="spread" ${settings.mode === 'spread' ? 'checked' : ''}> ${tx('do pozostałych wiosek', 'all other villages')}</label> &nbsp;
					<label><input type="radio" name="${NS}_mode" value="single" ${settings.mode === 'single' ? 'checked' : ''}> ${tx('do jednej', 'one village')}:</label>
					<select id="${NS}_targetId"><option value="">— ${tx('wybierz', 'choose')} —</option>${targetOptions}</select></td></tr>
				<tr><td>${tx('Uzupełniaj do', 'Fill up to')}</td>
					<td>${resInputs('fillTo', settings.fillTo)}
					<input type="button" class="btn" id="${NS}_fillAvg" value="${tx('średnia', 'average')}" title="${avg.map(fmt).join(' / ')}">
					<input type="button" class="btn" id="${NS}_fillMax" value="${tx('do pełna', 'full')}">
					<small id="${NS}_fillAvgInfo"></small></td></tr>
				<tr><td>${tx('W wiosce zawsze zostaje', 'Always keep in village')}</td>
					<td>${resInputs('reserve', settings.reserve)} <small id="${NS}_reserveInfo"></small></td></tr>
				<tr><td>${tx('Najdalej', 'Farthest')}</td>
					<td><input id="${NS}_far" type="text" inputmode="decimal" style="width:45px"> <span id="${NS}_farUnit"></span>${minPerField
						? ` = <input id="${NS}_far_h" type="text" inputmode="numeric" style="width:30px"> h <input id="${NS}_far_min" type="text" inputmode="numeric" style="width:30px"> min <span id="${NS}_far_sec"></span>` : ''} <small>(${tx('0 = bez limitu', '0 = no limit')})</small></td></tr>
			</table>
			<details><summary style="cursor:pointer;padding:4px 2px">${tx('Więcej ustawień', 'More settings')} <small id="${NS}_moreInfo"></small></summary>
			<table class="vis" style="width:100%">
				<tr><td style="width:190px">${tx('Zostaw wolnych kupców', 'Keep merchants free')}</td>
					<td>${numIn('tradersSafeguard', settings.tradersSafeguard, 50)} <small>${tx('w każdej wiosce', 'in every village')}</small></td></tr>
				<tr><td>${tx('Najwyżej w spichlerzu', 'Fill Warehouse at most to')}</td>
					<td><input id="${NS}_fillPercent" type="number" min="1" max="100" style="width:50px" value="${settings.fillPercent}"> %</td></tr>
				<tr><td>${tx('Pomiń transporty poniżej', 'Skip transports below')}</td>
					<td>${numIn('minTransport', settings.minTransport, 70)} <small>${tx('surowców', 'resources')}</small></td></tr>
				<tr><td>${tx('Transporty', 'Transports')}</td>
					<td><label>${chk('countIncoming', settings.countIncoming)} ${tx('licz surowce w drodze', 'count incoming resources')}</label> &nbsp;
					<label>${chk('useRelays', settings.useRelays)} ${tx('przez pośredników', 'use villages on the way')} <small>(${tx('szybciej, ale więcej wezwań', 'faster, but more requests')})</small></label></td></tr>
			</table></details>
			</div>
			<div style="margin-top:8px">
				<input type="button" class="btn" id="${NS}_create" value="${tx('Opracuj plan', 'Create plan')}">
				<input type="button" class="btn btn-disabled" id="${NS}_execute" value="${tx('Wykonaj plan', 'Carry out plan')}">
			</div>
			<div id="${NS}_plan" style="margin-top:8px"></div>
		</div>`;

		$($('#content_value').length ? '#content_value' : $('#mobileContent').length ? '#mobileContent' : 'body').first().prepend(html);

		// Pola oraz godziny i minuty to jedno ustawienie: zmiana jednego przelicza drugie; sekund się nie wpisuje
		panelState.far = settings.maxDistance;
		const farBox = id => $('#' + NS + '_far' + id);
		const typed = box => { const n = Number(String(box.val()).replace(',', '.')); return n > 0 && n < 1e6 ? n : 0; };
		const showUnit = () => farBox('Unit').text(fieldsWord(panelState.far));
		const showFields = () => { farBox('').val(oneDecimal(panelState.far)); showUnit(); };
		const showTime = () => {
			const sec = Math.round(panelState.far * minPerField * 60);
			farBox('_h').val(Math.floor(sec / 3600));
			farBox('_min').val(Math.floor(sec / 60) % 60);
			farBox('_sec').text(sec % 60 ? `${sec % 60} s` : '');
		};
		showFields(); showTime();
		farBox('').on('input', function () { panelState.far = typed($(this)); showTime(); showUnit(); });
		farBox('_h').add(farBox('_min')).on('input', () => {
			panelState.far = (typed(farBox('_h')) * 60 + typed(farBox('_min'))) / minPerField;
			showFields(); farBox('_sec').text('');
		});
		farBox('').on('change', showFields);

		let countSeq = 0;
		const updateDonorCount = async () => {
			const s = readPanel();
			const seq = ++countSeq;
			storageSet('settings', s); // ustawienia zapamiętywane od razu przy każdej zmianie

			// „Bez dawców”: wyszarzone pola dawców i wymuszony tryb „rozdziel”
			const off = !s.useDonors;
			$(`#${NS} tr.${NS}_donorRow`).toggle(!off);
			$('#' + NS + '_donorMatch').css('visibility', s.donorByStorage && s.donorByPoints ? 'visible' : 'hidden');   // „i / lub” ma sens dopiero przy dwóch warunkach; miejsce zostaje, żeby pola nie skakały
			$('#' + NS + '_reserveInfo').text(s.useDonors ? tx('(poza dawcami)', '(not in donors)') : '');
			// co w „Więcej ustawień” jest inne niż domyślnie, widać też po zwinięciu
			const changed = [
				[tx(`wolni kupcy ${s.tradersSafeguard}`, `free merchants ${s.tradersSafeguard}`), s.tradersSafeguard > 0],
				[tx(`spichlerz ${s.fillPercent}%`, `Warehouse ${s.fillPercent}%`), s.fillPercent !== DEFAULTS.fillPercent],
				[tx(`pomiń poniżej ${fmt(s.minTransport)}`, `skip below ${fmt(s.minTransport)}`), s.minTransport > 0],
				[tx('bez surowców w drodze', 'incoming resources not counted'), !s.countIncoming],
				[tx('pośrednicy', 'villages on the way'), s.useRelays]].filter(x => x[1]).map(x => x[0]);
			$('#' + NS + '_moreInfo').text(changed.length ? '(' + changed.join(', ') + ')' : '');
			// „do pełna” nie ma sensu bez dawców (nikt nie miałby nadmiaru) – przełączamy na średnią
			$('#' + NS + '_fillMax').toggle(!off);
			if (off) { $('#' + NS + '_donorCount').text(''); return; }
			if (!hasCriteria(s)) { $('#' + NS + '_donorCount').text(tx('→ zaznacz spichlerz albo punkty', '→ tick Warehouse or points')); return; }
			if (seq !== countSeq) { return; } // w międzyczasie zmieniono ustawienia
			const count = villages.filter(donorTest(s)).length;
			$('#' + NS + '_donorCount').text(tx(`→ dawców: ${count} z ${villages.length}`, `→ donors: ${count} of ${villages.length}`));
		};
		$('#' + NS).on('input change', `#${NS}_settings input, #${NS}_settings select`, updateDonorCount);
		updateDonorCount();

		// Tryb pola „Uzupełniaj do”: średnia / do pełna (aktualizowane same) albo ręcznie
		let fillToMode = settings.fillToMode || 'manual';
		const MODE_INFO = { avg: tx('średnia, liczona na nowo przy każdym planie', 'average, recalculated for every plan'), full: tx('do pełna', 'full') };
		const showModeInfo = () => $('#' + NS + '_fillAvgInfo').text(MODE_INFO[fillToMode] || '');
		const setFillTo = mode => {
			fillToMode = mode;
			autoFillTo(villages, mode, $('#' + NS + '_countIncoming').is(':checked')).forEach((v, i) => $('#' + NS + '_fillTo_' + i).val(v));
			$('#' + NS + '_fillAvg').attr('title', autoFillTo(villages, 'avg', $('#' + NS + '_countIncoming').is(':checked')).map(fmt).join(' / '));
			showModeInfo();
			$('#' + NS + '_fillTo_0').trigger('change');
		};
		// cel liczony sam: przy jednej wiosce „do pełna”, przy rozdzielaniu średnia; liczby wpisane ręcznie zostają
		$(`input[name=${NS}_mode], input[name=${NS}_useDonors]`).on('change', () => {
			if (fillToMode !== 'manual') { setFillTo(effective(readPanel()).mode === 'single' ? 'full' : 'avg'); }
		});
		// wpisanie liczby od razu zaznacza ten warunek dawców
		[['donorMinCapacity', 'donorByStorage'], ['donorMinPoints', 'donorByPoints']].forEach(([field, box]) => $('#' + NS + '_' + field).on('input', () => $('#' + NS + '_' + box).prop('checked', true)));
		// wybór wioski z listy od razu włącza „do jednej”
		$('#' + NS + '_targetId').on('change', function () {
			const single = $(`input[name=${NS}_mode][value=single]`);
			if (this.value && !single.prop('checked')) { single.prop('checked', true).trigger('change'); }
		});
		$('#' + NS + '_countIncoming').on('change', () => { if (fillToMode === 'avg') { setFillTo('avg'); } });
		$('#' + NS + '_fillAvg').on('click', () => setFillTo('avg'));
		$('#' + NS + '_fillMax').on('click', () => setFillTo('full'));
		// ręczna zmiana liczby wyłącza automatyczną aktualizację
		$('#' + NS).on('input', `[id^="${NS}_fillTo_"]`, () => { fillToMode = 'manual'; showModeInfo(); updateDonorCount(); });
		showModeInfo();
		panelState.fillToMode = () => fillToMode;
		panelState.setFillTo = setFillTo;
		updateDonorCount(); // ponownie, gdy przyciski są już podpięte

		$('#' + NS + '_toggleSettings').on('click', function (e) {
			e.preventDefault();
			const t = $('#' + NS + '_settings').toggle();
			$(this).text(t.is(':visible') ? tx('Ukryj ustawienia', 'Hide settings') : tx('Pokaż ustawienia', 'Show settings'));
		});

		let planReady = false; // „Wykonaj plan” działa tylko dla planu opracowanego teraz, a nie starego z pamięci

		let busy = false;
		$('#' + NS + '_create').on('click', async () => {
			if (busy) { return; }
			busy = true;
			planReady = false;
			storageRemove('plan');
			$('#' + NS + '_execute').addClass('btn-disabled');
			$('#' + NS + '_plan').html(`<i>${tx('Wczytuję wioski…', 'Loading villages…')}</i>`);
			try {
				const s = readPanel();
				storageSet('settings', s);
				// Zawsze świeże dane: surowce, kupcy i transporty w drodze z chwili kliknięcia
				const fresh = await fetchVillages();
				$('#' + NS + '_incomingCount').text(fresh.incomingCount);
				$('#' + NS + '_incomingWarning').html(warningHtml(fresh));
				if (s.fillToMode === 'avg' || s.fillToMode === 'full') {
					// średnia / do pełna z aktualnych danych (surowce i spichlerze mogły się zmienić)
					s.fillTo = autoFillTo(fresh, s.fillToMode, s.countIncoming);
					if (s.priorityAuto) { s.priorityLevel = s.fillTo.map(x => Math.floor(x / 2)); }
					s.fillTo.forEach((v, i) => $('#' + NS + '_fillTo_' + i).val(v));
					storageSet('settings', s);
				}
				const summons = createPlan(fresh, s);
				renderPlan(summons, fresh, s);
				const now = new Date();
				$('#' + NS + '_plan').prepend(`<small>${tx('Dane z godziny', 'Data from')} ${now.toLocaleTimeString(tx('pl-PL', 'en-GB'), PL ? { timeZone: 'Europe/Warsaw' } : undefined)}.</small>`);
				if (summons.length) {
					savePlan(summons, planGuard(fresh, s));
					planReady = true;
					// po opracowaniu planu chowamy ustawienia, żeby plan był od razu widoczny
					$('#' + NS + '_settings').hide();
					$('#' + NS + '_toggleSettings').text(tx('Pokaż ustawienia', 'Show settings'));
					$('#' + NS + '_execute').removeClass('btn-disabled');
				}
			} catch (ex) {
				$('#' + NS + '_plan').html('');
				notify(NAME + ': ' + errorText(ex));
			} finally {
				busy = false;
			}
		});

		$('#' + NS + '_execute').on('click', () => {
			const plan = planReady ? loadPlan() : null;
			if (!plan) { notify(planExpired ? noPlanMessage() : NAME + ': ' + tx('najpierw opracuj plan.', 'create a plan first.')); return; }
			location.href = callUrl(plan);
		});
	}

	// Dlaczego nie ma żadnego transportu – jedno zdanie z pierwszą przyczyną, którą gracz może zmienić
	function whyEmpty(villages, settings) {
		const s = effective(settings), isDonor = donorTest(s);
		if (s.useDonors && !villages.some(isDonor)) { return tx('Żadna wioska nie spełnia warunków dawcy.', 'No village meets the donor conditions.'); }
		if (!countShort([], villages, s, 0)) { return tx('Nikomu nic nie brakuje.', 'No village needs anything.'); }
		const plan = change => createPlan(villages, Object.assign({}, s, { useRelays: false }, change)).length > 0;
		if (s.minTransport > 0 && plan({ minTransport: 0 })) { return tx('Wszystkie transporty są mniejsze niż ustawione minimum.', 'All transports are smaller than the set minimum.'); }
		if (s.maxDistance > 0 && plan({ minTransport: 0, maxDistance: 0 })) { return tx('Wioski z surowcami są za daleko. Zwiększ odległość.', 'Villages with resources are too far away. Increase the distance.'); }
		if (villages.every(v => v.tradersFree - s.tradersSafeguard <= 0)) { return tx('Nie ma wolnych kupców.', 'There are no free merchants.'); }
		return tx('Nie ma czego wysłać: brakuje nadmiaru potrzebnego surowca, wolnych kupców albo miejsca w spichlerzu. Spróbuj niższego „Uzupełniaj do”, np. średniej.', 'Nothing to send: there is no surplus of the needed resource, no free merchants or no room in the Warehouse. Try a lower “Fill up to”, e.g. the average.');
	}

	function readPanel() {
		// Puste pole = wartość domyślna (a nie 0) – inaczej np. pusta „pojemność od” robi dawcą każdą wioskę
		const num = (id, def = 0) => {
			const raw = String($('#' + NS + '_' + id).val() ?? '').trim();
			return raw === '' ? def : Math.max(0, Number(raw) || 0);
		};
		const arr = id => [0, 1, 2].map(i => num(id + '_' + i));
		const s = {
			useDonors: $(`input[name=${NS}_useDonors]:checked`).val() !== '0',
			donorByStorage: $('#' + NS + '_donorByStorage').is(':checked'),
			donorMinCapacity: num('donorMinCapacity', DEFAULTS.donorMinCapacity),
			donorByPoints: $('#' + NS + '_donorByPoints').is(':checked'),
			donorMinPoints: num('donorMinPoints', DEFAULTS.donorMinPoints),
			donorMatch: $('#' + NS + '_donorMatch').val() === 'any' ? 'any' : 'all',
			donorKeep: arr('donorKeep'),
			mode: $(`input[name=${NS}_mode]:checked`).val() || 'single',
			targetId: String($('#' + NS + '_targetId').val() || ''),
			fillTo: arr('fillTo'),
			fillToMode: panelState.fillToMode(),
			priorityAuto: true,
			priorityLevel: arr('fillTo').map(x => Math.floor(x / 2)),
			fillPercent: Math.min(100, Math.max(1, num('fillPercent', DEFAULTS.fillPercent) || DEFAULTS.fillPercent)),
			reserve: arr('reserve'),
			tradersSafeguard: num('tradersSafeguard'),
			minTransport: num('minTransport'),
			countIncoming: $('#' + NS + '_countIncoming').is(':checked'),
			useRelays: $('#' + NS + '_useRelays').is(':checked'),
			maxDistance: panelState.far
		};
		return s;
	}

	// O ile zmieni się stan każdej wioski po całym planie
	function planChange(summons) {
		const change = {};
		const add = (id, amounts, sign) => { const c = change[id] || (change[id] = [0, 0, 0]); amounts.forEach((n, i) => { c[i] += sign * n; }); };
		summons.forEach(x => x.transports.forEach(tr => { add(tr.origin, tr.amounts, -1); add(x.destination, tr.amounts, 1); }));
		return change;
	}
	// Ile wiosek po planie nadal ma mniej niż cel (drobne braki do 1000 pomijamy)
	function countShort(summons, villages, settings, tolerance = 1000) {
		const s = effective(settings), change = planChange(summons), isDonor = donorTest(s);
		return villages.filter(v => (s.mode === 'single' ? v.id === String(s.targetId) : !isDonor(v)) && [0, 1, 2].some(i => {
			const goal = Math.min(s.fillTo[i], Math.floor(v.capacity * s.fillPercent / 100));
			return goal - v.resources[i] - (s.countIncoming ? v.incoming[i] : 0) - (change[v.id] || [0, 0, 0])[i] > tolerance;
		})).length;
	}

	function renderPlan(summons, villages, s) {
		const short = countShort(summons, villages, s);
		const shortText = !short ? '' : `<p style="margin:4px 0">${tx(`<b>${short}</b> ${plural(short, 'wioska', 'wioski', 'wiosek')} nadal ${plural(short, 'ma', 'mają', 'ma')} mniej niż „Uzupełniaj do”.`,
			`<b>${short}</b> ${villagesWord(short)} will still have less than “Fill up to”.`)} ${s.maxDistance > 0
			? tx('Może pomóc większa odległość albo niższy cel.', 'A longer distance or a lower amount may help.')
			: tx('Brakuje surowców albo wolnych kupców.', 'There are not enough resources or free merchants.')}</p>`;
		const byId = Object.fromEntries(villages.map(v => [v.id, v]));
		const label = id => {
			const v = byId[id];
			return v ? `${$('<div>').text(v.name).html()} (${v.coords.x}|${v.coords.y})` : id;
		};
		const resCells = a => a.map((n, i) => `<td>${resIcon(RES_CLASSES[i], fmt(n))}</td>`).join('');

		const length = (tr, s) => distance(byId[tr.origin].coords, byId[s.destination].coords);
		const trip = (tr, s) => (minPerField ? travelTime(length(tr, s)) : oneDecimal(length(tr, s)) + ' ' + fieldsWord(length(tr, s)));
		if (!summons.length) {
			$('#' + NS + '_plan').html(`<b>${tx('Brak transportów', 'No transports')}.</b> ${whyEmpty(villages, s)}`);
			return;
		}

		// tyle surowców naprawdę dojdzie; odcinki przez pośrednika nie liczą się podwójnie
		const total = Object.values(planChange(summons)).reduce((t, c) => t.map((n, i) => n + Math.max(0, c[i])), [0, 0, 0]);
		const relayTag = ` <small>(${tx('pośrednik', 'on the way')})</small>`;
		let rows = '';
		summons.forEach((s, idx) => {
			const sum = s.transports.reduce((t, tr) => t.map((v, i) => v + tr.amounts[i]), [0, 0, 0]);
			const relays = s.transports.some(tr => tr.relay) ? relayTag : '';
			// Wiersz wioski docelowej – kliknięcie rozwija/zwija listę wiosek wysyłających
			rows += `<tr class="${NS}_dest" data-idx="${idx}" style="cursor:pointer" title="${tx('Kliknij, aby rozwinąć', 'Click to expand')}">` +
				`<th><span class="${NS}_arrow">▶</span> ${idx + 1}. ${label(s.destination)} ` +
				`<small>(${s.transports.length} ${villagesWord(s.transports.length)})</small>${relays}</th>` +
				`${resCells(sum).replace(/<td>/g, '<th>').replace(/<\/td>/g, '</th>')}</tr>`;
			for (const tr of s.transports) {
				const tag = tr.relay ? relayTag : '';
				rows += `<tr class="row_b ${NS}_src" data-idx="${idx}" style="display:none">` +
					`<td style="padding-left:28px">${label(tr.origin)}${tag} <small>${trip(tr, s)}</small></td>${resCells(tr.amounts)}</tr>`;
			}
		});

		$('#' + NS + '_plan').html(`
			<p>${tx('Wezwań', 'Requests')}: <b>${summons.length}</b> (${tx('tyle razy klikniesz „Poproś o surowce”', 'this is how many times you will click “Request resources”')}).
			${tx('Razem', 'Total')}: ${total.map((n, i) => `${RES_NAMES[i]} ${fmt(n)}`).join(', ')}.
			${tx('Najdłuższa trasa', 'Longest route')}: ${fieldsText(Math.max(...summons.flatMap(x => x.transports.map(tr => length(tr, x)))))}.
			&nbsp; <a href="#" id="${NS}_expandAll">${tx('Rozwiń wszystko', 'Expand all')}</a> | <a href="#" id="${NS}_collapseAll">${tx('Zwiń wszystko', 'Collapse all')}</a>
			| <a href="#" id="${NS}_togglePlan">${tx('Ukryj plan', 'Hide plan')}</a></p>
			${shortText}
			<div id="${NS}_planBox" style="max-height:320px;overflow-y:auto;border:1px solid #c1a264">
				<table class="vis" style="width:100%">${rows}</table>
			</div>`);

		const setOpen = (idx, open) => {
			$(`#${NS}_plan tr.${NS}_src[data-idx="${idx}"]`).toggle(open);
			$(`#${NS}_plan tr.${NS}_dest[data-idx="${idx}"] .${NS}_arrow`).text(open ? '▼' : '▶');
		};
		$(`#${NS}_plan tr.${NS}_dest`).on('click', function () {
			const idx = $(this).data('idx');
			setOpen(idx, !$(`#${NS}_plan tr.${NS}_src[data-idx="${idx}"]`).first().is(':visible'));
		});
		$(`#${NS}_expandAll`).on('click', e => { e.preventDefault(); summons.forEach((_, i) => setOpen(i, true)); });
		$(`#${NS}_collapseAll`).on('click', e => { e.preventDefault(); summons.forEach((_, i) => setOpen(i, false)); });
		$(`#${NS}_togglePlan`).on('click', function (e) {
			e.preventDefault();
			const box = $(`#${NS}_planBox`).toggle();
			$(this).text(box.is(':visible') ? tx('Ukryj plan', 'Hide plan') : tx('Pokaż plan', 'Show plan'));
		});
	}

	// ---------- Ekran Rynek > Wezwij ----------

	// Wiersz (komputer) albo ramka (telefon) .supply_location, data-village="ID": pola resource[ID][wood|stone|iron], checkbox select-village,
	// data-res = surowce wioski, .traders = wolni/wszyscy kupcy (gra poprawia je po wysłaniu)
	function getCallRows() {
		const rows = {};
		$('#village_list .supply_location').each(function () {
			const tr = $(this), id = String(tr.attr('data-village'));
			const checkbox = tr.find('input[name="select-village"]')[0];
			const fields = RES_CLASSES.map(res => tr.find(`input[name="resource[${id}][${res}]"]`)[0]);
			if (!checkbox || fields.some(f => !f)) { return; }
			rows[id] = {
				tr, checkbox, fields,
				resources: fields.map(f => Number($(f).closest('[data-res]').data('res')) || 0),
				traders: toNumber(tr.find('.traders').text().split('/')[0])
			};
		});
		return rows;
	}

	// Pokazuje pola z kwotami zaznaczonej wioski albo jej surowce, gdy nie jest zaznaczona (tak jak gra)
	function showFields(row, on) {
		row.fields.forEach(field => {
			$(field).toggleClass('hide_toggle', !on).prop('disabled', !on).closest('[data-res]').find('.res').toggleClass('hide_toggle', on);
		});
	}
	function clearRow(row) {
		if (row.checkbox.checked) { $(row.checkbox).trigger('click'); }
		row.fields.forEach(field => { $(field).val(''); });
	}
	function fillRow(row, amounts) {
		if (!row.checkbox.checked) { $(row.checkbox).trigger('click'); }
		showFields(row, true);
		row.fields.forEach((field, i) => { $(field).val(amounts[i]); });
		$(row.fields[0]).trigger('change');   // gra sprawdza, czy surowce zmieszczą się w spichlerzu
		row.fields.forEach((field, i) => { $(field).val(amounts[i]); });
	}

	// Wioska, do której wyśle formularz Wezwij widoczny na stronie (z adresu formularza)
	function formVillage() {
		const form = $('form[name="call-resources"]')[0];
		if (!form) { return null; }
		try {
			return new URL(form.getAttribute('action') || '', location.href).searchParams.get('village');
		} catch (e) { return null; }
	}

	// Wczytuje formularz Wezwij następnej wioski w miejsce bieżącego (bez przeładowania strony).
	// Tylko odczyt (GET) i wypełnienie pól – wezwanie wysyła gracz.
	async function loadCallFormFor(plan) {
		notify(NAME + ': ' + tx('wczytuję wezwanie…', 'loading the request…'), 'InfoMessage', 1500);
		const html = await load(callUrl(plan));
		const doc = $('<div>').append($.parseHTML(html)); // bez wykonywania skryptów strony
		const newForm = doc.find('form[name="call-resources"]')[0];
		if (!newForm && !plan.sent && /"buildings":\{[^}]*"market":"?0"?[,}]/.test(html)) { return 'no market'; }   // poziom Rynku z danych gry
		if (!newForm) { throw tx('Nie wczytałem ekranu Wezwij. Odśwież stronę i spróbuj ponownie.', 'Could not load the Request page. Reload the page and try again.') + premiumHint(); }
		const oldForm = $('form[name="call-resources"]')[0];
		if (!oldForm) {
			notify(NAME + ': ' + tx('otwieram stronę Wezwij, tam kliknij skrypt jeszcze raz.', 'opening the Request page, click the script again there.'), 'InfoMessage');
			location.href = callUrl(plan);
			return 'reload';
		}   // np. otwarta jest wioska bez Rynku
		$(oldForm).replaceWith(newForm);
		if (String(formVillage()) !== String(plan.summons[0].destination)) {
			throw tx('Wczytałem formularz innej wioski, więc przerywam. Odśwież stronę.', 'The loaded form belongs to another village, so I stopped. Reload the page.');
		}
		// gra nie obsługuje podmienionego formularza, więc zaznaczanie wiosek robimy sami; wysyła go sama przeglądarka
		$(newForm).on('change', 'input[name="select-village"]', function () {
			const row = getCallRows()[String($(this).closest('.supply_location').attr('data-village'))];
			if (row) { showFields(row, this.checked); }
		}).on('change', 'input[name="select-all"], .select-all-trigger', function () {
			const on = this.checked;
			Object.values(getCallRows()).forEach(row => { row.checkbox.checked = on; showFields(row, on); });
		});

		const cell = doc.find('#menu_row2_village');
		const target = cell.length ? cell.text().trim() + ' ' + cell.closest('tr').find('b.nowrap').first().text().trim() : villageLabel(html, plan);
		$('#' + NS + '_banner').remove();
		$(newForm).before(`<div id="${NS}_banner" class="info_box" style="margin:5px 0"><div class="content"><b>${NAME}:</b> ` +
			`${tx('wezwanie do wioski', 'request to village')} <b>${$('<div>').text(target).html()}</b></div></div>`);
		return 'ready';
	}
	// Nazwa wioski z danych gry w kodzie strony (na telefonie nie ma jej w nagłówku)
	function villageLabel(html, plan) {
		try { return JSON.parse('"' + html.match(/"display_name":"((?:[^"\\]|\\.)*)"/)[1] + '"'); } catch (e) { return 'ID ' + plan.summons[0].destination; }
	}

	// Jakiej części wiosek ubyło kupców albo surowców od kliknięcia (wioska bez wolnych kupców znika z listy); 0 = wezwanie nie poszło
	const sentShare = (rows, checks) => checks.filter(c => !rows[c.id] || rows[c.id].traders < c.traders ||
		c.amounts.some((n, i) => n > 0 && rows[c.id].resources[i] < c.resources[i] - n / 2)).length / checks.length;
	const planText = () => localStorage.getItem(storageKey('plan'));
	// Oddaje graczowi pusty formularz: nic starego się nie wyśle, a własne wezwanie da się zrobić ręcznie
	function resetForm() {
		if (!$('#' + NS + '_banner').length) { return; }   // formularz gry, nie nasz
		$('form[name=call-resources]').find(':submit, .btn').off('click.' + NS);
		Object.values(getCallRows()).forEach(clearRow);
		$('#' + NS + '_banner').remove();
	}
	function savePlanState(plan) { if (plan.summons.length) { storageSet('plan', plan); } else { storageRemove('plan'); } }

	const unsureText = '<br>' + tx('Nie mam pewności, czy poprzednie wezwanie poszło w całości. Sprawdź je w Transportach.', 'It is not certain that the last request was sent in full. Check it in Transports.');

	async function executeOnCallScreen() {
		let seen = planText();
		const plan = loadPlan();
		if (!plan) { resetForm(); notify(noPlanMessage()); return; }
		const changed = () => {
			if (planText() === seen) { return false; }
			resetForm();
			notify(NAME + ': ' + tx('plan zmienił się w międzyczasie, np. w drugiej karcie. Kliknij skrypt jeszcze raz.', 'the plan has changed in the meantime, e.g. in another tab. Click the script again.'));
			return true;
		};
		const save = () => { plan.touched = Date.now(); savePlanState(plan); seen = planText(); };

		// 1. Ostatnio kliknięte wezwanie skreślamy dopiero, gdy naprawdę poszło
		let repeated = false, unsure = false;
		if (plan.sent) {
			// ślad na stronie wczytanej po kliknięciu jest pewny; w innym razie sprawdzamy na świeżo pobranym formularzu
			let rows = getCallRows();
			const fresh = performance.timeOrigin > plan.sentAt && plan.sent.every(c => rows[c.id]);
			let share = fresh ? sentShare(rows, plan.sent) : 0;
			if (!share) {
				if (await loadCallFormFor(plan) !== 'ready') { return; }
				if (changed()) { return; }
				share = sentShare(getCallRows(), plan.sent);
			}
			const age = Date.now() - (plan.sentAt || 0);
			if (!share && age >= 0 && age < 15000) {
				resetForm();
				notify(NAME + ': ' + tx('gra jeszcze nie potwierdziła wezwania. Kliknij skrypt za kilka sekund.', 'the game has not confirmed the request yet. Click the script in a few seconds.'));
				return;
			}
			// po dłuższej przerwie kupcy mogli już wrócić, więc brak śladu niczego nie dowodzi: nie wypełniamy drugi raz, tylko ostrzegamy
			const tooLate = age < 0 || age > 120000;
			if (share || tooLate) { plan.summons.shift(); unsure = share < 1; } else { repeated = true; }
			delete plan.sent; delete plan.sentAt;
			save();
			if (!plan.summons.length) { resetForm(); notify(NAME + ': ' + tx('plan wykonany.', 'the plan is complete.') + (unsure ? unsureText : ''), 'SuccessMessage'); return; }
		}

		// 2. Wypełniamy następne, najwyżej tym, co wioski mają teraz
		const summon = plan.summons[0];
		const ids = summon.transports.map(tr => String(tr.origin));
		const loaded = await loadCallFormFor(plan);
		if (loaded === 'reload' || changed()) { return; }
		if (loaded === 'no market') {
			const more = plan.summons.length > 1;
			plan.summons.shift(); save(); resetForm();
			notify(NAME + ': ' + tx('ta wioska nie ma Rynku, więc pomijam jej wezwanie.', 'this village has no Market, so its request is skipped.') +
				(more ? tx(' Kliknij skrypt, wypełni następne.', ' Click the script to fill in the next one.') : tx(' To było ostatnie wezwanie z planu.', ' It was the last request of the plan.')) + (unsure ? unsureText : ''));
			return;
		}
		const rows = getCallRows();
		let filled = 0, reduced = 0;
		for (const tr of summon.transports) {
			const row = rows[String(tr.origin)];
			const g = plan.guard, keep = !g ? [0, 0, 0] : g.donors.includes(String(tr.origin)) ? g.donorKeep : g.reserve;
			const have = row ? tr.amounts.map((n, i) => Math.max(0, Math.min(n, row.resources[i] - keep[i]))) : [0, 0, 0];
			const sum = have[0] + have[1] + have[2], carry = row ? Math.max(0, row.traders - (g ? g.traders : 0)) * MERCHANT_CAPACITY : 0;
			const amounts = sum > carry ? have.map(n => Math.floor(n * carry / sum)) : have;
			if (amounts.some((n, i) => n < tr.amounts[i])) { reduced++; }
			if (amounts.some(n => n > 0)) { fillRow(row, amounts); filled++; }
		}
		const left = plan.summons.length - 1;
		const next = left ? tx(` Potem kliknij skrypt, wypełni następne (zostało: ${left}).`, ` Then click the script to fill in the next one (${left} left).`) : tx(' To ostatnie wezwanie z planu.', ' This is the last request of the plan.');
		if (!filled) {
			plan.summons.shift(); save(); resetForm();
			notify(NAME + ': ' + tx('wioski z tego wezwania nie mają już surowców albo kupców, więc je pomijam.', 'the villages of this request have no resources or merchants left, so it is skipped.') +
				(left ? tx(' Kliknij skrypt, wypełni następne.', ' Click the script to fill in the next one.') : '') + (unsure ? unsureText : ''));
			return;
		}

		// 3. Kliknięcie gracza: zapamiętujemy, co wysyła; drugie kliknięcie i druga karta nie wyślą tego samego
		const form = $('form[name=call-resources]');
		const sendButtons = form.find(':submit').length ? form.find(':submit') : form.find('.btn');
		sendButtons.off('click.' + NS).on('click.' + NS, function (e) {
			const stop = text => { e.preventDefault(); e.stopImmediatePropagation(); notify(NAME + ': ' + text); };
			// Gra wysyła bez przeładowania – zdejmujemy kursor z przycisku, żeby kolejny Enter nic nie wysłał
			setTimeout(() => { if (document.activeElement) { document.activeElement.blur(); } }, 0);
			const current = storageGet('plan');
			if (!isPlan(current) || current.sent || current.timestamp !== plan.timestamp || String(current.summons[0].destination) !== String(summon.destination)) {
				stop(tx('to wezwanie było już kliknięte albo jest nieaktualne. Kliknij skrypt.', 'this request has already been clicked or is out of date. Click the script.'));
				return;
			}
			const checks = Object.entries(getCallRows()).filter(([, row]) => row.checkbox.checked)
				.map(([id, row]) => ({ id, amounts: row.fields.map(f => toNumber($(f).val())), resources: row.resources, traders: row.traders }))
				.filter(c => c.amounts.some(n => n > 0));
			if (!checks.length) {
				current.summons.shift(); savePlanState(current);
				stop(tx('nic nie zaznaczono, więc pomijam to wezwanie.', 'nothing is selected, so this request is skipped.') + (left ? tx(' Kliknij skrypt, wypełni następne.', ' Click the script to fill in the next one.') : ''));
				return;
			}
			current.sent = checks; current.sentAt = Date.now();
			storageSet('plan', current);
			if (!(storageGet('plan') || {}).sent) { stop(tx('brak miejsca w pamięci przeglądarki, więc nie wysyłam.', 'no space left in the browser storage, so nothing is sent.')); }
		});

		// Kursor na przycisku gry – Enter wysyła wezwanie (jedno naciśnięcie = jedno wezwanie)
		if (sendButtons[0]) { sendButtons[0].focus(); }
		notify(`${NAME}: ` + (repeated ? '<b>' + tx('nie widzę śladu poprzedniego wezwania, więc wypełniłem je jeszcze raz. Najpierw sprawdź „Nadchodzące surowce”.', 'there is no sign of the last request, so it is filled in again. Check “Incoming resources” first.') + '</b> ' : '') +
			tx('sprawdź i kliknij „Poproś o surowce” albo naciśnij Enter.', 'check it and click “Request resources” or press Enter.') + next +
			(unsure ? unsureText : '') +
			(reduced ? '<br>' + tx(`${reduced} ${plural(reduced, 'wioska ma', 'wioski mają', 'wiosek ma')} teraz mniej niż w planie, więc pójdzie mniej.`, `${reduced} ${reduced === 1 ? 'village has' : 'villages have'} less than planned now, so less will be sent.`) : ''),
			repeated ? 'ErrorMessage' : 'SuccessMessage');
	}

	// ---------- Start ----------

	// jedno uruchomienie naraz: gra potrafi wykonać skrót dwa razy, a gracz kliknąć, zanim poprzednie skończy
	const sinceStart = Date.now() - (window[NS + '_lastRun'] || 0);
	if ((sinceStart >= 0 && sinceStart < 500) || window[NS + '_running']) { return; }
	window[NS + '_lastRun'] = Date.now();
	window[NS + '_running'] = true;

	try {
		// Panel działa w każdym przeglądzie wiosek (dane i tak są pobierane z Produkcji),
		// bo gra nie zawsze ma mode=prod w adresie – pamięta ostatnio wybrany przegląd.
		const isProd = game_data.screen === 'overview_villages';
		const isCall = game_data.screen === 'market' &&
			(game_data.mode === 'call' || /[?&]mode=call(&|$)/.test(location.href) || $('form[name="call-resources"]').length > 0);

		if (isProd) {
			if ($('#' + NS).length) { $('#' + NS).remove(); return; } // drugie kliknięcie chowa panel
			notify(NAME + ': ' + tx('wczytuję wioski…', 'loading villages…'), 'InfoMessage', 1500);
			const settings = loadSettings();
			const [villages] = await Promise.all([fetchVillages(), loadSpeed()]);
			renderPanel(villages, settings);
			return;
		}

		if (isCall) {
			await executeOnCallScreen();
			return;
		}

		const plan = loadPlan();
		if (plan && plan.sent && plan.summons.length === 1 && Math.abs(Date.now() - (plan.sentAt || 0)) > 120000) {   // ostatnie wezwanie kliknięto dawno, nie ma już czego sprawdzać
			storageRemove('plan');
			notify(NAME + ': ' + tx('plan wykonany.', 'the plan is complete.') + unsureText, 'SuccessMessage');
			return;
		}
		if (plan) {
			location.href = callUrl(plan);
		} else {
			// Poza Przeglądami i bez planu: przejście do Przeglądy > Produkcja bieżącej wioski
			// (np. https://zz1.tribalwars.works/game.php?village=2708&screen=overview_villages&mode=prod).
			// Tam kolejne kliknięcie skryptu otworzy panel.
			location.href = '/game.php?village=' + game_data.village.id + '&screen=overview_villages&mode=prod&group=0&page=-1' + sitterParam();
		}
	} catch (ex) {
		notify(NAME + ': ' + errorText(ex));
		console.error(NAME, ex);
	} finally {
		window[NS + '_running'] = false;
	}
})();
