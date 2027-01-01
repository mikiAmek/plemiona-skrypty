/*
 * Równe Zbieractwo v2.7.11
 * Autor: Mavionis
 *
 * Plac > Zbieractwo masowe: uruchom skrypt. Pojawi się panel z ustawieniami.
 * (Uruchomiony na innym ekranie – przenosi do Zbieractwa masowego.)
 *
 * Zaznaczasz jednostki, a skrypt sam dobiera wspólny zestaw wojsk dla wiosek z wybranej grupy (wszystkie strony)
 * i dzieli go na poziomy tak, żeby wszystkie oddziały wróciły mniej więcej o tej samej godzinie.
 * Każde kliknięcie skrótu (albo przycisku „Następny krok”) = jedna akcja: wpisuje zestaw kolejnego poziomu
 * w formularz gry i zaznacza wioski, które według planu mają go wysłać, albo przechodzi na następną stronę.
 * Następny poziom wypełnia dopiero, gdy poprzedni naprawdę poszedł. Wysyłasz SAM przyciskiem „Wyślij” gry.
 *
 * Skrypt niczego nie wysyła: nie klika „Wyślij” i nie ustawia na nim kursora. Dane wiosek czyta zwykłymi
 * zapytaniami GET do strony Zbieractwa masowego (tylko odczyt, z przerwą między stronami).
 * Wymaga Konta Premium (Zbieractwo masowe to funkcja premium).
 * Ustawienia z panelu są zapamiętywane w przeglądarce (localStorage), osobno dla każdego konta.
 * Skrypt nie używa ciasteczek i nie łączy się z żadnymi stronami poza serwerem gry.
 */

(function () {
	'use strict';

	const PL = typeof game_data === 'undefined' || String(game_data.locale || 'pl').indexOf('pl') === 0;
	const tx = (pl, en) => (PL ? pl : en);   // po polsku na polskich światach, na innych po angielsku
	const notify = (msg, type, ms) => {
		if (typeof UI !== 'undefined' && UI[type || 'ErrorMessage']) { UI[type || 'ErrorMessage'](msg, ms || 8000); }
		else { alert(String(msg).replace(/<br>/g, '\n').replace(/<[^>]+>/g, '')); }
	};
	if (typeof game_data === 'undefined' || typeof jQuery === 'undefined') {
		notify('Równe Zbieractwo / Equal Scavenging: uruchom skrypt na stronie gry. / Run the script on a game page.');
		return;
	}

	const NAME = tx('Równe Zbieractwo', 'Equal Scavenging (Równe Zbieractwo)');
	const VERSION = 'v2.7.11';
	const NS = 'RowneZbieractwo';
	const LATE_MARGIN = 10;             // s od wypełnienia do kliknięcia „Wyślij” (tryb Uzupełnij)
	const EVEN = 180;                   // o tyle sekund najwyżej różnią się powroty poziomów w jednym zestawie
	const serverNow = () => Math.floor((typeof Timing !== 'undefined' && Timing.getCurrentServerTime ? Timing.getCurrentServerTime() : Date.now()) / 1000);
	const MIN_POP = 10;                 // gra przyjmuje oddział od 10 populacji
	const PLAN_TTL = 30 * 60 * 1000;    // plan starszy niż 30 min trzeba przeliczyć
	const PAGE_DELAY = 250;             // ms przerwy między pobieraniem kolejnych stron (bez zasypywania serwera)
	const SCAV_UNITS = ['spear', 'sword', 'axe', 'archer', 'light', 'marcher', 'heavy', 'knight'];
	const UNIT_NAMES = {
		spear: tx('Pikinier', 'Spear fighter'), sword: tx('Miecznik', 'Swordsman'), axe: tx('Topornik', 'Axeman'), archer: tx('Łucznik', 'Archer'),
		light: tx('Lekki kawalerzysta', 'Light cavalry'), marcher: tx('Łucznik na koniu', 'Mounted archer'), heavy: tx('Ciężki kawalerzysta', 'Heavy cavalry'), knight: tx('Rycerz', 'Paladin')
	};

	const DEFAULTS = {
		units: { spear: false, sword: false, axe: false, archer: false, light: true, marcher: false, heavy: false, knight: false },
		reserve: { spear: 0, sword: 0, axe: 0, archer: 0, light: 0, marcher: 0, heavy: 0, knight: 0 },
		levels: [true, true, true, true],
		mode: 'best',      // 'best' – Optymalnie (najwięcej łupu na godzinę); 'time' – Wróć po; 'fill' – Uzupełnij
		hours: 95 / 60,    // Wróć po: 1:35
		rangeOn: false,    // Optymalnie: false = bez ograniczeń, true = w zakresie od–do
		rangeMin: 1,       // zakres czasu powrotu w godzinach (0 = bez ograniczenia z tej strony)
		rangeMax: 3,
		tolMin: 3          // uzupełnianie: o ile minut później niż już wysłane może wrócić nowy oddział
	};

	// ---------- Pomocnicze ----------

	const fmt = n => Math.round(n).toLocaleString(tx('pl-PL', 'en-GB'));
	const fmtTime = s => {
		s = Math.round(s);
		return Math.floor(s / 3600) + ':' + String(Math.floor(s % 3600 / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
	};
	const esc = t => $('<i>').text(t).html();
	const wiosek = n => (n === 1 ? 'wioska' : n % 10 >= 2 && n % 10 <= 4 && !(n % 100 >= 12 && n % 100 <= 14) ? 'wioski' : 'wiosek');
	const villagesText = n => `${fmt(n)} ${tx(wiosek(n), n === 1 ? 'village' : 'villages')}`;
	// Godzina według czasu gry; powrót następnego dnia ma dopisek „jutro”
	// Polskie światy: przesunięcie strefy serwera (Warszawa) na daną chwilę, także po zmianie czasu; inne: to, co podaje gra
	const zoneFormat = (() => { try { return PL ? new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Warsaw', hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }) : null; } catch (e) { return null; } })();
	const shiftAt = t => {
		if (!zoneFormat || !Number.isFinite(t)) { return Number(window.server_utc_diff) || 0; }
		const p = {}, whole = Math.floor(t / 60) * 60;
		zoneFormat.formatToParts(whole * 1000).forEach(x => { p[x.type] = Number(x.value); });
		return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) / 1000 - whole;
	};
	const clock = sec => {
		const now = serverNow(), then = now + sec;
		const at = new Date((then + shiftAt(then)) * 1000), day = t => Math.floor((t + shiftAt(t)) / 86400);
		const days = day(then) - day(now);
		return (days === 1 ? tx('jutro ', 'tomorrow ') : days > 1 ? tx(`za ${days} dni `, `in ${days} days `) : '') + String(at.getUTCHours()).padStart(2, '0') + ':' + String(at.getUTCMinutes()).padStart(2, '0');
	};
	const sitterParam = () =>
		(game_data.player.sitter && game_data.player.sitter !== '0') ? '&t=' + game_data.player.id : '';

	const fmtHours = h => { const m = Math.round(h * 60); return Math.floor(m / 60) + ':' + String(m % 60).padStart(2, '0'); };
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

	function loadSettings() {
		const s = JSON.parse(JSON.stringify(DEFAULTS));
		const saved = storageGet('settings2') || {};
		for (const u of SCAV_UNITS) {
			if (saved.units && typeof saved.units[u] === 'boolean') { s.units[u] = saved.units[u]; }
			if (saved.reserve && Number.isFinite(saved.reserve[u])) { s.reserve[u] = Math.max(0, saved.reserve[u]); }
		}
		if (Array.isArray(saved.levels) && saved.levels.length === 4) { s.levels = saved.levels.map(Boolean); }
		if (['time', 'best', 'fill'].includes(saved.mode)) { s.mode = saved.mode; }
		if (Number.isFinite(saved.hours) && saved.hours >= 5 / 60 && saved.hours <= 24) { s.hours = saved.hours; } // krótsze = pozostałość starego formatu
		for (const k of ['rangeMin', 'rangeMax']) { if (Number.isFinite(saved[k]) && saved[k] >= 0 && saved[k] <= 24) { s[k] = saved[k]; } }
		if (typeof saved.rangeOn === 'boolean') { s.rangeOn = saved.rangeOn; }
		if (Number.isFinite(saved.tolMin) && saved.tolMin >= 0) { s.tolMin = saved.tolMin; }
		return s;
	}

	// ---------- Dane z gry (tylko odczyt) ----------

	// Odczytuje jedną wartość JSON (obiekt, tablicę lub liczbę) z tekstu, zaczynając od pozycji i.
	function readJsonValue(text, i) {
		while (/[\s,]/.test(text[i])) { i++; }
		const start = i;
		if (text[i] === '{' || text[i] === '[') {
			let depth = 0;
			let inString = false;
			for (; i < text.length; i++) {
				const c = text[i];
				if (inString) {
					if (c === '\\') { i++; } else if (c === '"') { inString = false; }
				} else if (c === '"') { inString = true; }
				else if (c === '{' || c === '[') { depth++; }
				else if (c === '}' || c === ']') { depth--; if (depth === 0) { i++; break; } }
			}
			return { value: JSON.parse(text.slice(start, i)), end: i };
		}
		const m = /^-?\d+(\.\d+)?/.exec(text.slice(i));
		if (!m) { throw tx('Nieoczekiwany format danych zbieractwa.', 'Unexpected format of the scavenging data.'); }
		return { value: Number(m[0]), end: i + m[0].length };
	}

	// Strona przekazuje dane do gry jako argumenty new ScavengeMassScreen(poziomy, jednostki, liczba, wioski, ...)
	function parseMassPage(html) {
		const at = html.indexOf('new ScavengeMassScreen(');
		if (at === -1) { throw tx('Nie znaleziono danych Zbieractwa masowego.', 'The Mass Scavenging data was not found.'); }
		let pos = at + 'new ScavengeMassScreen('.length;
		const options = readJsonValue(html, pos); pos = options.end;
		const units = readJsonValue(html, pos); pos = units.end;
		const third = readJsonValue(html, pos); pos = third.end;
		const villages = readJsonValue(html, pos);
		if (!Array.isArray(villages.value)) { throw tx('Nieoczekiwany format listy wiosek zbieractwa.', 'Unexpected format of the village list.'); }
		return { options: options.value, units: units.value, villages: villages.value };
	}

	// Grupa wybrana w grze: { id, name }
	function activeGroup() {
		const el = $('strong.group-menu-item').first();
		return el.length ? { id: String(el.attr('data-group-id')), name: el.text().trim().replace(/^[>\[]\s*|\s*[<\]]$/g, '').trim() } : null;
	}

	const currentPage = () => Number((/[?&]page=(\d+)/.exec(location.href) || [])[1] || 0);
	const pageUrl = page => '/game.php?village=' + game_data.village.id + '&screen=place&mode=scavenge_mass&page=' + page + sitterParam();

	// Aktualne wojska wszystkich wiosek aktywnej grupy – wszystkie strony listy (tylko odczyt)
	async function fetchAllPages() {
		let options = null;
		let units = null;
		const villages = [];
		const seen = new Set();
		let pages = 0;
		for (let page = 0; page < 200; page++) {
			if (page > 0) { await new Promise(r => setTimeout(r, PAGE_DELAY)); }
			const html = await $.get(pageUrl(page));
			const data = parseMassPage(html);
			options = options || data.options;
			units = units || data.units;
			// strona bez nowych wiosek = koniec listy (zabezpieczenie przed czytaniem w kółko tej samej strony)
			const fresh = data.villages.filter(v => !seen.has(v.village_id));
			if (!fresh.length) { break; }
			fresh.forEach(v => { seen.add(v.village_id); v._page = page; });
			villages.push(...fresh);
			pages = page + 1;
			if (!/rel="next"/.test(html)) { break; }
		}
		return { options, units, villages, pages };
	}

	// ---------- Obliczenia ----------

	// Czas zbieractwa (s) dla łupu `haul` – wzór gry, parametry z danych poziomu
	const duration = (opt, haul) =>
		(Math.pow(haul * haul * 100, opt.duration_exponent) + opt.duration_initial_seconds) * opt.duration_factor;
	// Łup, przy którym zbieractwo trwa dokładnie `seconds`
	const haulForDuration = (opt, seconds) => {
		const base = seconds / opt.duration_factor - opt.duration_initial_seconds;
		return base > 0 ? Math.sqrt(Math.pow(base, 1 / opt.duration_exponent) / 100) : 0;
	};

	// Plan: wspólny zestaw na każdy poziom (te same liczby dla wszystkich wiosek – tak działa formularz gry).
	// Każdy poziom dostaje tę samą mieszankę w proporcji 1/łup poziomu, więc wszystkie oddziały wracają razem.
	async function createPlan(data, settings) {
		const unitIds = SCAV_UNITS.filter(u => settings.units[u] && data.units[u] && data.units[u].carry > 0);
		if (!unitIds.length) { throw tx('Zaznacz co najmniej jedną jednostkę.', 'Select at least one unit.'); }
		const levels = [1, 2, 3, 4].filter(id => settings.levels[id - 1] && data.options[id]);
		if (!levels.length) { throw tx('Zaznacz co najmniej jeden poziom.', 'Select at least one level.'); }
		const carry = unitIds.map(u => data.units[u].carry), pop = unitIds.map(u => data.units[u].pop);
		const U = unitIds.length;
		const lf = id => data.options[id].loot_factor;

		const active = data.villages.filter(v => v.has_rally_point).map(v => ({
			v,
			cf: v.unit_carry_factor || 1,
			avail: unitIds.map(u => Math.max(0, (v.unit_counts_home[u] || 0) - (settings.reserve[u] || 0))),
			free: levels.filter(id => {
				const st = v.options[id];
				return st && !st.is_locked && !st.unlock_time && !st.scavenging_squad;
			})
		})).filter(x => x.free.length && x.avail.some(n => n > 0));
		if (!active.length) { throw tx('W tej grupie żadna wioska nie ma wolnego poziomu i wojsk do wysłania.', 'No village in this group has a free level and troops to send.'); }

		// flaga „Pojemność łupu” powiększa łup wioski i tym samym wydłuża jej zbieractwo
		const factors = [...new Set(active.map(x => x.cf))].sort((p, q) => p - q);
		active.forEach(x => { x.f = factors.indexOf(x.cf); });

		const sum = (t, w) => { let a = 0; for (let k = 0; k < U; k++) { a += t[k] * w[k]; } return a; };

		// Wynik zestawu dla podanych wiosek; poziomy wypełniane po kolei od najwyższego. Oddziały, które wróciłyby po `limit`, nie idą.
		const rest = new Array(U);
		function simulate(pool, tpls, limit, record) {
			const hauls = tpls.map(tp => sum(tp.t, carry) * lf(tp.id));
			const times = factors.map(f => tpls.map((tp, i) => duration(data.options[tp.id], hauls[i] * f)));
			const sends = record ? tpls.map(() => []) : null;
			let loot = 0, perSec = 0, first = Infinity, seconds = 0;
			for (const x of pool) {
				let got = 0, time = 0;
				for (let k = 0; k < U; k++) { rest[k] = x.avail[k]; }
				for (let i = 0; i < tpls.length; i++) {
					if (!x.free.includes(tpls[i].id) || times[x.f][i] > limit + 0.5) { continue; }
					const t = tpls[i].t;
					let ok = true;
					for (let k = 0; k < U; k++) { if (rest[k] < t[k]) { ok = false; break; } }
					if (!ok) { continue; }
					for (let k = 0; k < U; k++) { rest[k] -= t[k]; }
					got += hauls[i] * x.cf;
					time = Math.max(time, times[x.f][i]);
					if (sends) { sends[i].push(x.v.village_id); }
				}
				if (got) {
					loot += got; perSec += got / time;
					first = Math.min(first, time); seconds = Math.max(seconds, time);
				}
			}
			return { loot, perSec, sends, times, first, seconds };
		}

		// Mieszanki do sprawdzenia: przekroje wszystkich wiosek, osobno każdego typu wiosek (np. off i obrona),
		// pojedyncze jednostki i kilka prawdziwych wiosek
		function mixesFor(pool) {
			const out = [], seen = new Set();
			const add = m => { const key = m.join(); if (m.some(n => n > 0) && !seen.has(key)) { seen.add(key); out.push(m); } };
			const slices = (list, on) => {
				const cols = unitIds.map((_, k) => (on[k] ? list.map(x => x.avail[k]).sort((p, q) => p - q) : null));
				for (const q of [0.1, 0.25, 0.5, 0.75, 0.9, 1]) { add(cols.map(c => (c ? c[Math.round(q * (c.length - 1))] : 0))); }
			};
			slices(pool, unitIds.map(() => true));
			const types = {};
			for (const x of pool) {
				const all = sum(x.avail, carry);
				const key = x.avail.map((n, k) => (n * carry[k] >= all * 0.05 ? 1 : 0)).join('');
				(types[key] = types[key] || []).push(x);
			}
			Object.keys(types).sort((p, q) => types[q].length - types[p].length).slice(0, 8).forEach(key => slices(types[key], [...key].map(Number)));
			unitIds.forEach((_, k) => { const list = pool.filter(x => x.avail[k] > 0); if (list.length) { slices(list, unitIds.map((__, n) => n === k)); } });
			const byCarry = pool.slice().sort((p, q) => sum(p.avail, carry) - sum(q.avail, carry));
			for (let n = 1; n <= 8; n++) { add(byCarry[Math.round(n / 8 * (byCarry.length - 1))].avail.slice()); }
			return out;
		}

		// co ok. 50 ms oddajemy sterowanie przeglądarce, żeby strona nie zamarzała przy dużym koncie
		let lastPause = performance.now();
		const pause = async () => { if (performance.now() - lastPause > 50) { await new Promise(done => setTimeout(done, 0)); lastPause = performance.now(); } };

		// targetSec ustawione → najwięcej łupu z powrotem najpóźniej po tym czasie; brak → najwięcej łupu na godzinę (w zakresie `range`)
		// fracs (tylko z targetSec): jakie części zestawu wracającego dokładnie po targetSec sprawdzić; mniejszy zestaw wraca
		// wcześniej, ale stać na niego więcej wiosek
		async function search(pool, targetSec, range, fracs) {
			const exact = !fracs;   // bez fracs: tylko zestaw wracający dokładnie po targetSec (jak dotąd)
			if (exact) { fracs = [1]; }
			let tooShort = false, tooSmall = false, tooBig = false;
			const poolLevels = levels.filter(id => pool.some(x => x.free.includes(id))).reverse();
			const make = (lv, m, sc) => {
				const inv = lv.reduce((t, id) => t + 1 / lf(id), 0);
				return lv.map(id => ({ id, t: m.map(n => Math.floor(n * sc / lf(id) / inv + 1e-9)) }));
			};
			const rate = (lv, tpls) => {
				if (tpls.some(tp => sum(tp.t, pop) < MIN_POP)) { tooSmall = true; return null; }
				const res = simulate(pool, tpls, targetSec || (range ? range[1] : Infinity));
				if (!res.loot) { tooBig = true; return null; }
				if (range && res.first < range[0]) { return null; }
				return { lv, tpls, score: targetSec ? res.loot : res.perSec };
			};
			// zestaw wracający dokładnie po targetSec w wioskach z premią do łupu `f`
			const scaleFor = (lv, m, f) => {
				const inv = lv.reduce((t, id) => t + 1 / lf(id), 0);
				const haul = haulForDuration(data.options[lv[0]], targetSec);
				if (haul <= 0) { tooShort = true; return 0; }
				return haul * inv / sum(m, carry) / f;
			};
			const tryMix = (lv, m, sc) => {
				let best = null;
				for (const f of targetSec ? factors : [1]) {
					const size = targetSec ? scaleFor(lv, m, f) * sc : sc;
					const got = size ? rate(lv, make(lv, m, size)) : null;
					if (got && (!best || got.score > best.score)) { best = got; best.m = m.map(n => n * size); best.frac = sc; }
				}
				return best;
			};

			const mixes = mixesFor(pool);
			let top = [];
			for (let mask = 1; mask < (1 << poolLevels.length); mask++) {
				const lv = poolLevels.filter((_, i) => mask & (1 << i));
				for (const m of mixes) {
					let best = null;
					for (let k = 0; k < (targetSec ? fracs.length : 31); k++) {
						const got = tryMix(lv, m, targetSec ? fracs[k] : 0.02 * Math.pow(50, k / 30));   // 0,02 … 1 wojsk tej mieszanki
						if (got && (!best || got.score > best.score)) { best = got; }
					}
					if (best) { top.push(best); }
					await pause();
				}
				// zostaje 12 najlepszych i po 2 z każdej kombinacji poziomów, żeby dostrajanie zaczynało z różnych miejsc
				const perLevels = {};
				top = top.sort((p, q) => q.score - p.score).filter((x, n) => { const key = x.lv.join(); perLevels[key] = (perLevels[key] || 0) + 1; return n < 12 || perLevels[key] <= 2; });
			}
			// Dostrajanie najlepszych: cały zestaw i każda jednostka osobno trochę w górę albo w dół, dopóki to coś daje
			for (let n = 0; n < top.length; n++) {
				for (const jump of [0.25, 0.08, 0.025, 0.008]) {
					for (let better = true, round = 0; better && round < 12; round++) {
						better = false;
						for (let k = targetSec && exact ? 0 : -1; k < U; k++) {
							for (const dir of [1 + jump, 1 / (1 + jump), 0]) {
								if (k < 0 && !dir) { continue; }
								const cur = top[n].m, min = jump * Math.max(...cur) * 0.1;
								const m = cur.map((v, i) => (k >= 0 && i !== k ? v : dir > 1 && !v ? min : v * dir));
								if (!m.some(v => v > 0)) { continue; }
								// z targetSec wielkość całego zestawu to część zestawu „dokładnie na czas” (najwyżej 1)
								const got = tryMix(top[n].lv, m, !targetSec ? 1 : k < 0 ? Math.min(1, top[n].frac * dir) : top[n].frac);
								if (got && got.score > top[n].score * 1.00001) { top[n] = got; better = true; }
							}
						}
						await pause();
					}
				}
			}
			let found = top.sort((p, q) => q.score - p.score)[0] || null;
			// śladowe ilości jednostki (np. 2 topory) tylko zaśmiecają zestaw: bez niej, jeśli wynik prawie się nie zmienia
			for (let k = 0; found && k < U; k++) {
				if (!found.m[k] || found.m[k] * carry[k] > sum(found.m, carry) * 0.03) { continue; }
				const got = tryMix(found.lv, found.m.map((v, i) => (i === k ? 0 : v)), targetSec ? found.frac : 1);
				if (got && got.score > found.score * 0.995) { found = got; }
			}
			if (found) { await topUp(found, rate); }
			return { found, tooShort, tooSmall, tooBig };
		}

		// Zaokrąglanie w dół zostawia trochę miejsca: dokładamy po jednostce, jeśli wynik rośnie, a poziomy nadal wracają razem
		async function topUp(found, rate) {
			for (let better = true, round = 0; better && round < 60; round++) {
				better = false;
				for (let i = 0; i < found.tpls.length; i++) {
					for (let k = 0; k < U; k++) {
						if (!found.m[k]) { continue; }
						const tpls = found.tpls.map(tp => ({ id: tp.id, t: tp.t.slice() }));
						tpls[i].t[k]++;
						const times = tpls.map(tp => duration(data.options[tp.id], sum(tp.t, carry) * lf(tp.id)));
						if (Math.max(...times) - Math.min(...times) > EVEN) { continue; }
						const got = rate(found.lv, tpls);
						if (got && got.score > found.score * 1.0000001) { found.tpls = tpls; found.score = got.score; better = true; }
					}
				}
				await pause();
			}
		}

		let best = null, limits = null, pool = active, limit = Infinity;
		const tolSec = settings.mode === 'fill' ? settings.tolMin * 60 : 0;
		if (settings.mode === 'fill') {
			// Uzupełnianie: nowe oddziały wracają nie później niż te, które już są na zbieractwie w danej wiosce
			const now = serverNow();
			// zapas na przeklikanie wszystkich poziomów i stron: minuta i 5 s na każde wypełnienie, najwyżej 5 min
			const margin = Math.min(300, 60 + 5 * levels.length * (data.pages || 1));
			limits = {};
			for (const x of active) {
				const ret = Object.values(x.v.options || {}).map(o => o && o.scavenging_squad && o.scavenging_squad.return_time).filter(Boolean);
				if (ret.length) { limits[x.v.village_id] = Math.max(...ret); }
			}
			if (!Object.keys(limits).length) { throw tx('W tej grupie nic nie jest teraz na zbieractwie. Wybierz „Optymalnie” albo „Wróć za”.', 'No troops of this group are scavenging now. Choose “Best” or “Return in”.'); }
			const allowed = t => t - now - margin + tolSec;
			const left = Object.values(limits).map(allowed).filter(t => t > 0).sort((p, q) => p - q);
			// kandydaci na wspólny czas: pozostałe czasy powrotu wiosek (ok. 24 wartości, zawsze z najdłuższym)
			const step = Math.max(1, Math.floor(left.length / 24));
			const cands = [...new Set(left.filter((_, i) => i % step === 0).concat(left.slice(-1)))];
			for (const T of cands) {
				const some = active.filter(x => !limits[x.v.village_id] || allowed(limits[x.v.village_id]) >= T);
				const got = (await search(some, T)).found;
				if (got && (!best || got.score > best.score)) { best = got; pool = some; limit = T; }
			}
			if (!best) {
				// szczegóły, żeby było widać, czego brakuje: wojsk w domu czy czasu
				const homePop = Math.max(...active.map(x => sum(x.avail, pop)));
				const longest = Math.max(0, Math.max(...Object.values(limits)) - now + tolSec);
				throw tx(`Nie da się uzupełnić. Najwięcej wolnych zaznaczonych wojsk w jednej wiosce: ${fmt(homePop)} populacji, a najpóźniejszy dopuszczalny powrót jest za ${fmtTime(longest)}. W tym czasie nie zmieści się oddział min. 10 populacji.`,
					`Nothing can be filled up. The most selected troops free in one village: ${fmt(homePop)} population, and the latest allowed return is in ${fmtTime(longest)}. A squad of at least 10 population does not fit in that time.`);
			}
		} else if (settings.mode === 'time') {
			if (settings.hoursValid === false) { throw tx('Nieprawidłowy czas. Wpisz liczbę godzin i minut, razem najwyżej 24 godziny.', 'Invalid time. Enter the number of hours and minutes, 24 hours at most.'); }
			limit = settings.hours * 3600;
			// dwa przebiegi: zestaw dokładnie na czas (jak dotąd) i zestawy mniejsze, na które stać więcej wiosek; wygrywa większy łup
			const got = await search(active, limit);
			const part = await search(active, limit, null, [0.8, 0.6, 0.42, 0.28, 0.16, 0.08]);
			best = part.found && (!got.found || part.found.score > got.found.score) ? part.found : got.found;
			if (!best) {
				throw got.tooShort && !got.tooBig && !got.tooSmall
					? tx('Ten czas jest za krótki. Minimum to ok. ', 'This time is too short. The minimum is about ') + fmtTime(Math.min(...levels.map(id => duration(data.options[id], 0)))) + '.'
					: got.tooBig
						? tx(`Za mało wojsk na powrót za ${fmtHours(settings.hours)}. Skróć czas albo zaznacz więcej jednostek.`, `Not enough troops to return in ${fmtHours(settings.hours)}. Shorten the time or select more units.`)
						: tx('W tym czasie nie zmieści się oddział min. 10 populacji. Wydłuż czas.', 'A squad of at least 10 population does not fit in this time. Make the time longer.');
			}
		} else {
			const lo = settings.rangeOn ? settings.rangeMin : 0, hi = settings.rangeOn ? settings.rangeMax : 0;
			if (Number.isNaN(lo) || Number.isNaN(hi)) { throw tx('Nieprawidłowy zakres czasu. Wpisz liczbę godzin i minut, razem najwyżej 24 godziny.', 'Invalid time range. Enter the number of hours and minutes, 24 hours at most.'); }
			if (lo && hi && lo > hi) { throw tx('Zakres czasu: „od” jest większe niż „do”.', 'Time range: “from” is greater than “to”.'); }
			const range = lo || hi ? [lo * 3600, hi ? hi * 3600 : Infinity] : null;
			if (range) { limit = range[1]; }
			best = (await search(active, 0, range)).found;
			if (!best) {
				throw range
					? tx('W tym zakresie czasu nie da się złożyć zestawu. Przy tych wojskach zmniejsz „od” albo zwiększ „do”.', 'No squad fits in this time range. With these troops, lower “from” or raise “to”.')
					: tx('Za mało wojsk. Żadna wioska nie złoży oddziału min. 10 populacji.', 'Not enough troops. No village can form a squad of at least 10 population.');
			}
		}

		const res = simulate(pool, best.tpls, limit, true);
		// poziomy, na które żadna wioska nie wyśle, wypadają z planu (pozostałe i tak wracają razem)
		const used = best.tpls.map((tp, i) => ({ id: tp.id, ids: res.sends[i], secs: Object.fromEntries(factors.map((f, n) => [f, res.times[n][i]])), units: Object.fromEntries(unitIds.map((u, k) => [u, tp.t[k]]).filter(e => e[1] > 0)) })).filter(tp => tp.ids.length);
		const senders = new Set(used.flatMap(tp => tp.ids));
		const usedUnits = unitIds.filter(u => used.some(tp => tp.units[u]));
		const pageOf = {}, cf = {};
		active.forEach(x => { pageOf[x.v.village_id] = x.v._page || 0; if (x.cf !== 1) { cf[x.v.village_id] = x.cf; } });
		// lista kroków: strona po stronie (od otwartej), poziomy od najwyższego; tylko tam, gdzie jest co wysłać
		const pages = data.pages || 1, first = currentPage() < pages ? currentPage() : 0;
		const steps = [];
		for (const page of [first, ...Array.from({ length: pages }, (_, i) => i).filter(i => i !== first)]) {
			used.forEach((tp, i) => { const ids = tp.ids.filter(id => pageOf[id] === page); if (ids.length) { steps.push({ page, tpl: i, ids }); } });
		}
		return {
			time: Date.now(), at: 0, filled: false, steps, pages, limits, tolSec, cf,
			templates: used.map(({ id, units, secs, ids }) => ({ optionId: id, units, secs, count: ids.length })),
			first: res.first, seconds: res.seconds, loot: res.loot,
			villages: data.villages.length, active: active.length, senders: senders.size,
			droppedUnits: unitIds.filter(u => !usedUnits.includes(u)), skippedLevels: levels.filter(id => !used.some(tp => tp.id === id))
		};
	}

	// ---------- Formularz gry ----------

	function setInput(input, value) {
		$(input).val(value === '' ? '' : String(value));
		['input', 'keyup', 'change'].forEach(ev => input.dispatchEvent(new Event(ev, { bubbles: true })));
	}

	const cells = (optionId, state) => $(`#scavenge_mass_screen .mass-scavenge-table td.option-${optionId}.option-${state}`);
	const idOf = el => Number($(el).closest('tr').data('id'));

	// Wpisuje zestaw poziomu w wiersz wojsk gry i zaznacza kolumnę poziomu („Zaznacz wszystkie” gry).
	// Wcześniej odznacza wszystko inne, żeby z tym zestawem nie poszedł inny poziom. Zwraca, ile wiosek zaznaczono i ile wróciłoby za późno.
	async function fillLevel(template, step, plan) {
		const screen = $('#scavenge_mass_screen');
		const inputs = screen.find('.candidate-squad-widget input.unitsInput');
		if (!inputs.length) { throw tx('Nie znaleziono formularza Zbieractwa masowego na tej stronie.', 'The Mass Scavenging form was not found on this page.'); }
		// odznacz wszystko: najpierw „Zaznacz wszystkie” (gra odznacza wtedy całą kolumnę), potem pojedyncze wioski
		screen.find('.mass-scavenge-table input.select-all-col:checked, .mass-scavenge-table input.select-all-row:checked').each(function () { $(this).trigger('click'); });
		screen.find('.mass-scavenge-table td.option-inactive input[type=checkbox]:checked').each(function () { $(this).trigger('click'); });
		inputs.each(function () { setInput(this, template.units[this.name] ? template.units[this.name] : ''); });
		// gra odblokowuje pola wyboru dopiero po przeliczeniu wpisanego zestawu – czekamy do 5 s
		const colBox = () => screen.find(`.select-all-col[data-option="${template.optionId}"]`);
		if (!colBox().length) { throw tx(`Nie znaleziono kolumny poziomu ${template.optionId}.`, `The column of level ${template.optionId} was not found.`); }
		for (let i = 0; i < 50 && colBox().prop('disabled'); i++) { await new Promise(done => setTimeout(done, 100)); }
		if (colBox().prop('disabled')) { return { ticked: 0, late: 0 }; }
		colBox().trigger('click');
		// gra zaznacza każdą wioskę, która ma tyle wojsk; odznaczamy te, które wg planu nie wysyłają na ten poziom
		// (rezerwa „Zostaw w wiosce”, kolejność poziomów) oraz – w trybie Uzupełnij – te, które wróciłyby za późno
		const allowed = new Set(step.ids.map(Number));
		let late = 0;
		cells(template.optionId, 'inactive').find('input[type=checkbox]:checked').each(function () {
			const id = idOf(this);
			let ok = allowed.has(id);
			if (ok && plan.limits && plan.limits[id] && serverNow() + template.secs[plan.cf[id] || 1] + LATE_MARGIN > plan.limits[id] + plan.tolSec) { ok = false; late++; }
			if (!ok) { $(this).trigger('click'); }
		});
		// tylko przewinięcie widoku do tabeli i przycisku „Wyślij” (nad tabelą) – bez kursora na przycisku
		const table = screen.find('.mass-scavenge-table');
		if (table.length) { window.scrollTo({ top: Math.max(0, table.offset().top - 160), behavior: 'smooth' }); }
		return { ticked: cells(template.optionId, 'inactive').find('input[type=checkbox]:checked').length, late };
	}

	// Po wysłaniu gra zmienia klasę komórki z option-inactive na option-active (ukryte pole wyboru zostaje zaznaczone)
	const wasSent = (optionId, ids) => { const set = new Set(ids.map(Number)); return cells(optionId, 'active').filter(function () { return set.has(idOf(this)); }).length > 0; };
	const stillTicked = optionId => cells(optionId, 'inactive').find('input[type=checkbox]:checked').length > 0;

	// ---------- Kolejne kroki (1 kliknięcie = 1 akcja) ----------

	const isPlan = p => !!p && Number.isFinite(p.time) && Array.isArray(p.templates) && p.templates.every(t => t && t.units && typeof t.units === 'object' && Object.keys(t.units).every(u => SCAV_UNITS.includes(u) && Number.isInteger(t.units[u]) && t.units[u] >= 0) && [1, 2, 3, 4].includes(t.optionId) && t.secs && typeof t.secs === 'object' && Object.values(t.secs).every(n => Number.isFinite(n) && n > 0)) && !!p.cf &&
		Number.isInteger(p.at) && p.at >= 0 && Array.isArray(p.droppedUnits) && Array.isArray(p.skippedLevels) && Array.isArray(p.steps) && p.steps.length > 0 && p.steps.every(x => x && Number.isInteger(x.page) && Array.isArray(x.ids) && p.templates[x.tpl]);
	function loadPlan() {
		const plan = storageGet('plan3');
		return isPlan(plan) && Math.abs(Date.now() - plan.time) <= PLAN_TTL ? plan : null;
	}
	const savePlan = plan => storageSet('plan3', plan);
	const settingsKey = s => JSON.stringify([s.units, s.reserve, s.levels, s.mode,   // tylko to, co wpływa na wybrany tryb
		s.mode === 'time' ? s.hours : s.mode === 'fill' ? s.tolMin : s.rangeOn ? [s.rangeMin, s.rangeMax] : 0]);
	const stepText = (plan, x) => (plan.pages > 1 ? tx(`strona ${x.page + 1} z ${plan.pages}, `, `page ${x.page + 1} of ${plan.pages}, `) : '') + tx('poziom ', 'level ') + plan.templates[x.tpl].optionId;

	async function nextStep() {
		const plan = loadPlan();
		if (!plan) { notify(NAME + ': ' + tx('brak aktualnego planu. Kliknij „Oblicz zestaw”.', 'there is no current plan. Click “Calculate”.')); return; }
		const group = activeGroup();
		if (plan.group && group && plan.group.id !== group.id) {
			notify(NAME + ': ' + tx(`plan jest dla grupy „${esc(plan.group.name)}”, a teraz wybrana jest „${esc(group.name)}”. Zmień grupę albo kliknij „Oblicz zestaw”.`, `the plan is for the group “${esc(plan.group.name)}”, but “${esc(group.name)}” is selected now. Change the group or click “Calculate”.`));
			return;
		}
		if (plan.settings !== settingsKey(readPanel())) {
			notify(NAME + ': ' + tx('ustawienia się zmieniły. Kliknij „Oblicz zestaw”.', 'the settings have changed. Click “Calculate”.'));
			return;
		}

		// Poprzednie wypełnienie skreślamy dopiero, gdy naprawdę poszło
		const last = plan.steps[plan.at];
		if (last && plan.filled && last.page === currentPage()) {
			const level = plan.templates[last.tpl].optionId, mark = plan.time + '_' + plan.at;
			if (!stillTicked(level) && wasSent(level, last.ids)) { plan.at++; }
			else if (stillTicked(level)) {
				notify(NAME + ': ' + tx(`najpierw kliknij „Wyślij” dla poziomu ${level}. Żeby go pominąć, odznacz wioski.`, `first click “Send” for level ${level}. To skip it, untick the villages.`));
				return;
			} else if (window[NS + '_filled'] === mark) { plan.at++; }   // gracz sam odznaczył wioski, czyli pomija ten poziom
			plan.filled = false;                                         // w innym razie strona była odświeżona bez wysłania: wypełniamy jeszcze raz
			savePlan(plan);
		}

		const step = plan.steps[plan.at];
		if (!step) {
			storageRemove('plan3');
			renderProgress(null);
			notify(NAME + ': ' + tx('gotowe, wszystko z planu zostało zrobione.', 'done, the whole plan has been carried out.'), 'SuccessMessage');
			return;
		}
		if (currentPage() !== step.page) { location.href = pageUrl(step.page); return; }

		const template = plan.templates[step.tpl], where = stepText(plan, step);
		const got = await fillLevel(template, step, plan);
		// druga karta mogła w tym czasie policzyć nowy plan
		const now = loadPlan();
		if (!now || now.time !== plan.time) {
			notify(NAME + ': ' + tx('plan zmienił się w innej karcie. Kliknij jeszcze raz.', 'the plan has changed in another tab. Click again.'));
			return;
		}
		if (got.ticked) { plan.filled = true; window[NS + '_filled'] = plan.time + '_' + plan.at; } else { plan.at++; }
		savePlan(plan);
		renderProgress(plan);
		const lateText = got.late ? tx(` Bez wiosek, które wróciłyby za późno: ${got.late}.`, ` Left out, because they would return too late: ${got.late}.`) : '';
		if (got.ticked) {
			notify(`${NAME}: ${where}. ` + tx(`Zaznaczono wiosek: ${got.ticked}.${lateText} Sprawdź i kliknij „Wyślij”.`, `Villages selected: ${got.ticked}.${lateText} Check it and click “Send”.`), 'SuccessMessage');
		} else {
			notify(`${NAME}: ${where}. ` + (got.late
				? tx('Te oddziały wróciłyby już za późno. Kliknij „Oblicz zestaw”, żeby dobrać mniejsze, albo „Następny krok”, żeby pominąć ten poziom.', 'These squads would return too late by now. Click “Calculate” to get smaller ones, or “Next step” to skip this level.')
				: tx('Żadna wioska nie ma teraz tych wojsk, więc pomijam ten poziom. Jeśli wojska już wróciły, odśwież stronę i oblicz jeszcze raz.', 'No village has these troops now, so this level is skipped. If the troops are already back, reload the page and calculate again.')));
		}
	}

	// ---------- Panel ----------

	function unitIcon(u) {
		return `<img src="${image_base}unit/unit_${u}.png" style="vertical-align:middle">`;
	}
	// Czas z pól godzin i minut, w godzinach; oba puste → 0, błędny albo dłuższy niż doba → NaN
	function readTime(id) {
		const parts = ['h', 'm'].map(p => String($(`#${NS}_${id}_${p}`).val() ?? '').trim());
		const time = parts.every(x => /^\d*$/.test(x)) ? (Number(parts[0]) * 60 + Number(parts[1])) / 60 : NaN;
		return time <= 24 ? time : NaN;
	}

	function readPanel() {
		const s = JSON.parse(JSON.stringify(DEFAULTS));
		for (const u of SCAV_UNITS) {
			s.units[u] = $(`#${NS}_unit_${u}`).is(':checked');
			const raw = String($(`#${NS}_reserve_${u}`).val() ?? '').trim();
			s.reserve[u] = raw === '' ? 0 : Math.max(0, Math.floor(Number(raw)) || 0);
		}
		s.levels = [1, 2, 3, 4].map(i => $(`#${NS}_level_${i}`).is(':checked'));
		const mode = $(`input[name=${NS}_mode]:checked`).val() || 'best';
		s.rangeOn = mode === 'range';
		s.mode = s.rangeOn ? 'best' : mode;
		const hours = readTime('hours');
		s.hours = hours > 0 ? hours : DEFAULTS.hours;
		s.hoursValid = hours > 0;
		// zakres czasu powrotu w trybie Optymalnie (puste pole = bez ograniczenia)
		s.rangeMin = readTime('rmin');
		s.rangeMax = readTime('rmax');
		const tol = Number(String($(`#${NS}_tol`).val() ?? '').replace(',', '.'));
		s.tolMin = tol >= 0 && tol <= 1440 ? tol : DEFAULTS.tolMin;
		return s;
	}

	function renderPanel(settings) {
		const units = SCAV_UNITS.filter(u => game_data.units.includes(u));
		const named = (u, text) => `title="${UNIT_NAMES[u]}" aria-label="${text}: ${UNIT_NAMES[u]}"`;
		const unitCells = draw => units.map(draw).join('');
		const levelBoxes = [1, 2, 3, 4].map(i =>
			`<label class="tile"><input type="checkbox" id="${NS}_level_${i}" ${settings.levels[i - 1] ? 'checked' : ''}><b>${i}</b></label>`).join(' ');
		// „Optymalnie” ma dwie linie: bez ograniczeń (best) i z zakresem czasu (range)
		const chosen = settings.mode === 'best' && settings.rangeOn ? 'range' : settings.mode;
		const modeBox = (value, name) => `<label><input type="radio" name="${NS}_mode" value="${value}" ${chosen === value ? 'checked' : ''}> <b>${name}</b></label>`;
		// czas jak na zegarze, w dwóch polach: godziny:minuty; brak ograniczenia (0) = oba puste
		const timeBox = (id, hours, name) => {
			const total = Math.round(hours * 60);
			const box = (part, value, label) => `<input type="text" inputmode="numeric" maxlength="${part === 'h' ? 2 : 3}" class="time" id="${NS}_${id}_${part}" value="${total ? value : ''}" placeholder="–" aria-label="${name}, ${label}">`;
			return `<span style="white-space:nowrap">${box('h', Math.floor(total / 60), tx('godziny', 'hours'))}<b>:</b>${box('m', String(total % 60).padStart(2, '0'), tx('minuty', 'minutes'))}</span>`;
		};


		// gra ustawia etykietom display:block – w panelu mają być w jednej linii z polem
		if (!$('#' + NS + '_style').length) {
			$('head').append(`<style id="${NS}_style">
				#${NS}{margin-bottom:10px;padding:8px;line-height:18px}
				#${NS} label{display:inline;float:none;margin:0;white-space:nowrap;cursor:pointer}
				#${NS} input,#${NS} img{vertical-align:middle}
				#${NS} input[type=radio],#${NS} input[type=checkbox]{margin:0 3px 0 0}
				#${NS} table{width:100%;margin:0 0 6px 0}
				#${NS} .head{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:baseline;gap:2px 16px;margin-bottom:6px}
				#${NS} .head h3{margin:0}
				#${NS} .head a{font-size:11px;font-weight:normal;margin-left:10px;white-space:nowrap}
				#${NS} .name{width:125px}
				#${NS} .units{table-layout:fixed}
				#${NS} .units .unit{text-align:center;padding-left:0;padding-right:0}
				#${NS} .tile{display:inline-block;position:relative;box-sizing:border-box;min-width:34px;padding:3px 7px;border:1px solid #c1a264;border-radius:3px;background:#fff5da;text-align:center}
				#${NS} .tile input{position:absolute;opacity:0;width:0;height:0;margin:0}
				#${NS} .tile img,#${NS} .tile b{opacity:.35}
				#${NS} .tile:has(:checked){background:#c4f0a8;border-color:#4a8a1e}
				#${NS} .tile:has(:checked) img,#${NS} .tile:has(:checked) b{opacity:1}
				#${NS} .tile:has(:focus-visible){box-shadow:0 0 0 1px #2b1600}
				#${NS} .units input[type=number]{width:60px;max-width:100%;box-sizing:border-box}
				#${NS} .gap{margin-right:16px}
				#${NS} .time{width:26px;text-align:center;margin:0 2px}
				#${NS} .mode{line-height:26px;padding-left:20px;text-indent:-20px}
				#${NS} .bar{display:flex;align-items:center;gap:4px 12px;min-height:28px}
				#${NS} .bar .btn{flex:none;margin:0}
				#${NS} .result td{padding:4px}
				#${NS} .result b{font-size:16px;margin-right:6px}
				#${NS} .notes{margin:0 0 4px 2px}
				#${NS}_plan{margin-top:6px;display:flow-root}
				#${NS}_plan:empty{min-height:0 !important}
				#${NS}_next{font-size:14px;padding:4px 12px}
				@media (max-width:560px){
					#${NS} .units tr{display:grid;grid-template-columns:repeat(${units.length},1fr);gap:0 1px}
					#${NS} .units .name{grid-column:1/-1;width:auto}
					#${NS} .units .tile{min-width:0;padding:3px 5px}
					#${NS} .units input[type=number]{width:100%;padding:2px 1px;text-align:center;-moz-appearance:textfield;appearance:textfield}
					#${NS} .units input[type=number]::-webkit-inner-spin-button{display:none}
					#${NS} .when,#${NS} .when tbody,#${NS} .when tr,#${NS} .when td{display:block;width:auto}
					#${NS} .when .name{font-weight:bold}
					#${NS} .bar{align-items:flex-start;flex-direction:column}
					#${NS}_progress{min-height:36px}
				}</style>`);
		}
		$('#content_value').prepend(`
		<div id="${NS}" class="vis vis_item">
			<div class="head">
				<h3>${NAME} <small>${VERSION}</small><a href="#" role="button" id="${NS}_toggle" aria-controls="${NS}_settings"></a></h3>
				<span id="${NS}_group"></span>
			</div>
			<div id="${NS}_settings">
				<table class="vis units">
					<tr><td class="name">${tx('Wysyłaj', 'Send')}</td>${unitCells(u => `<td class="unit"><label class="tile" title="${UNIT_NAMES[u]}"><input type="checkbox" id="${NS}_unit_${u}" aria-label="${UNIT_NAMES[u]}" ${settings.units[u] ? 'checked' : ''}>${unitIcon(u)}</label></td>`)}</tr>
					<tr><td class="name">${tx('Zostaw w wiosce', 'Keep in village')}</td>${unitCells(u => `<td class="unit"><input type="number" min="0" id="${NS}_reserve_${u}" ${named(u, tx('Zostaw w wiosce', 'Keep in village'))} value="${settings.reserve[u]}"></td>`)}</tr>
				</table>
				<table class="vis when">
					<tr><td class="name">${tx('Poziomy', 'Levels')}</td><td>${levelBoxes}</td></tr>
					<tr><td class="name" style="vertical-align:top;line-height:26px">${tx('Powrót', 'Return')}</td><td>
						<div class="mode">${modeBox('best', tx('Optymalnie', 'Best'))} ${tx('bez ograniczeń', 'no limit')}</div>
						<div class="mode">${modeBox('range', tx('Optymalnie', 'Best'))} <span style="white-space:nowrap">${tx('od', 'from')} ${timeBox('rmin', settings.rangeMin, tx('Powrót od', 'Return from'))}</span> <span style="white-space:nowrap">${tx('do', 'to')} ${timeBox('rmax', settings.rangeMax, tx('Powrót do', 'Return to'))}</span></div>
						<div class="mode">${modeBox('time', tx('Wróć za', 'Return in'))} ${timeBox('hours', settings.hours, tx('Wróć za', 'Return in'))} ${tx('najpóźniej', 'at the latest')} <small>${tx('(godziny:minuty)', '(hours:minutes)')}</small></div>
						<div class="mode">${modeBox('fill', tx('Uzupełnij', 'Fill up'))} ${tx('wolne poziomy, powrót najwyżej', 'free levels, return at most')}
							<span style="white-space:nowrap"><input type="text" id="${NS}_tol" value="${settings.tolMin}" aria-label="${tx('Ile minut później', 'Minutes later')}" style="width:35px"> ${tx('min po już wysłanych', 'min after those already sent')}</span></div>
					</td></tr>
				</table>
			</div>
			<div class="bar"><input type="button" class="btn" id="${NS}_calc" value="${tx('Oblicz zestaw', 'Calculate')}">
				<span id="${NS}_warn"></span><span id="${NS}_summary"></span></div>
			<div id="${NS}_plan"></div>
		</div>`);

		const update = () => {
			const s = readPanel();
			storageSet('settings2', s);
			const noReserve = units.filter(u => s.units[u] && !s.reserve[u]);
			const icons = noReserve.map(u => unitIcon(u).replace('<img', `<img alt="${UNIT_NAMES[u]}" title="${UNIT_NAMES[u]}"`)).join('');
			$('#' + NS + '_warn').html(noReserve.length
				? `<b style="color:#b00000">${tx('Uwaga:', 'Note:')}</b> ` + tx(`nic nie zostaje: ${icons} Mogą wyjść wszystkie, także z atakowanych wiosek.`,
					`none kept: ${icons} All of them may leave, also from villages under attack.`)
				: '');
		};
		// wpisanie liczby od razu włącza tryb, do którego należy pole
		// Dopełnianie czasu: wpisana godzina od razu dostaje minuty „00”, a po wyjściu z pola 90 minut zmienia się w 1:30
		const pair = el => { const id = el.id.slice(0, -2); return [$('#' + id + '_h'), $('#' + id + '_m')]; };
		// wejście do pola zaznacza liczbę, więc wpisana zastępuje starą (kliknięcie samo zdjęłoby zaznaczenie)
		$('#' + NS).on('focusin', '.time', function () { this.select(); });
		$('#' + NS).on('mousedown', '.time', function (e) { if (e.button === 0) { e.preventDefault(); this.focus(); this.select(); } });
		$('#' + NS).on('input', '.time', function () {
			const [h, m] = pair(this);
			if (this === h[0]) {
				if (h.val() && !m.val()) { m.val('00'); } else if (!h.val() && !Number(m.val())) { m.val(''); }
			} else if (m.val() && !h.val()) { h.val('0'); }
		});
		$('#' + NS).on('focusout', '.time', function () {
			const [h, m] = pair(this), time = readTime(this.id.slice(NS.length + 1, -2));
			if (Number.isNaN(time)) { return; }   // błędny wpis zostaje, „Oblicz zestaw” powie, co poprawić
			const total = Math.round(time * 60);
			if (!total && this === h[0]) { return; }   // gracz może dopiero przechodzić do minut
			h.val(total ? Math.floor(total / 60) : '');
			m.val(total ? String(total % 60).padStart(2, '0') : '');
		});
		const pick = (name, value) => $(`input[name=${NS}_${name}][value=${value}]`).prop('checked', true);
		$('#' + NS).on('input', `[id^=${NS}_rmin], [id^=${NS}_rmax]`, () => { pick('mode', 'range'); });
		$('#' + NS).on('input', `[id^=${NS}_hours]`, () => { pick('mode', 'time'); });
		$('#' + NS).on('input', `#${NS}_tol`, () => { pick('mode', 'fill'); });
		$('#' + NS).on('input change', 'input', update);
		$('#' + NS + '_toggle').on('click', e => { e.preventDefault(); showSettings($('#' + NS + '_settings').is(':hidden')); })
			.on('keydown', e => { if (e.key === ' ') { e.preventDefault(); $(e.currentTarget).trigger('click'); } });
		update();
		showSettings(true);
		showGroup();
	}

	// Rozwija albo zwija ustawienia. Pola zostają na stronie, więc readPanel() działa tak samo;
	// po zwinięciu w miejscu ostrzeżenia jest krótki skrót ustawień
	function showSettings(open) {
		const s = readPanel();
		const range = (s.rangeMin ? tx('od ', 'from ') + fmtHours(s.rangeMin) : '') + (s.rangeMax ? tx(' do ', ' to ') + fmtHours(s.rangeMax) : '');
		const mode = s.mode === 'time' ? tx('Wróć za ', 'Return in ') + fmtHours(s.hours)
			: s.mode === 'fill' ? tx(`Uzupełnij, najwyżej ${s.tolMin} min później`, `Fill up, at most ${s.tolMin} min later`)
				: tx('Optymalnie', 'Best') + (s.rangeOn && range ? ' ' + range.trim() : '');
		const levels = [1, 2, 3, 4].filter(i => s.levels[i - 1]).join(', ');
		$('#' + NS + '_settings').toggle(open);
		$('#' + NS + '_warn').toggle(open);
		$('#' + NS + '_summary').toggle(!open).html(`${SCAV_UNITS.filter(u => s.units[u]).map(unitIcon).join('')} ${tx('Poziomy', 'Levels')}: ${levels}. ${mode}.`);
		$('#' + NS + '_toggle').attr('aria-expanded', String(open)).text(open ? tx('Ukryj ustawienia', 'Hide settings') : tx('Pokaż ustawienia', 'Show settings'));
	}

	// Na jakiej grupie pracuje skrypt; liczba wiosek jest pewna po obliczeniu albo gdy wszystko mieści się na jednej stronie
	function showGroup(villages) {
		const group = activeGroup();
		if (!group) { return; }
		const onPage = $('#scavenge_mass_screen .mass-scavenge-table tr[data-id]').length;
		const count = villages || (group.id === '0' ? Number(game_data.player.villages) : 0) || ($('.paged-nav-item').length ? 0 : onPage);
		$('#' + NS + '_group').html(`${tx('Grupa', 'Group')}: <b>${esc(group.name)}</b>${count ? ', ' + villagesText(count) : ''}`);
	}

	function renderPlan(plan) {
		const rows = plan.templates.map(tp =>
			`<tr><td>${tx('Poziom', 'Level')} ${tp.optionId}</td><td>${Object.keys(tp.units).filter(u => tp.units[u] > 0).map(u => `<span class="gap" style="white-space:nowrap">${unitIcon(u)} ${fmt(tp.units[u])}</span>`).join('')}</td><td>${tp.count}</td></tr>`).join('');
		const idle = plan.active - plan.senders;
		const notes = [], skipped = [];
		const flagText = plan.seconds - plan.first > 60 ? `<br>${tx(`ostatnie oddziały: ${clock(plan.seconds)}`, `last squads: ${clock(plan.seconds)}`)}` : '';
		if (idle > 0) { notes.push(tx(`Poza planem: ${villagesText(idle)} (za mało wojsk albo inna godzina powrotu). Po wysłaniu kliknij „Oblicz zestaw” jeszcze raz.`, `Not in this plan: ${villagesText(idle)} (too few troops or a different return time). After sending, click “Calculate” again.`)); }
		if (plan.droppedUnits.length) { skipped.push((plan.droppedUnits.length === 1 ? tx('jednostka ', 'unit ') : tx('jednostki ', 'units ')) + plan.droppedUnits.map(u => unitIcon(u).replace('<img', `<img alt="${UNIT_NAMES[u]}" title="${UNIT_NAMES[u]}"`)).join('')); }
		if (plan.skippedLevels.length) { skipped.push((plan.skippedLevels.length === 1 ? tx('poziom ', 'level ') : tx('poziomy ', 'levels ')) + plan.skippedLevels.join(', ') + tx(' (zajęte, nieodblokowane albo nieopłacalne)', ' (taken, locked or not worth it)')); }
		if (skipped.length) { notes.push(tx('Pominięte', 'Skipped') + ': ' + skipped.join(', ')); }
		const box = $('#' + NS + '_plan').css('min-height', '');
		box.html(`
			<table class="vis result">
				<tr><th style="width:50%">${tx('Powrót', 'Return')}</th><th>${tx('Łup', 'Haul')}</th></tr>
				<tr><td style="vertical-align:top"><b>${clock(plan.first)}</b> ${tx('za ok.', 'in about')} ${fmtTime(plan.first)}${flagText}</td>
					<td style="vertical-align:top"><b>${fmt(plan.loot)}</b> ${tx('surowców', 'resources')}</td></tr>
			</table>
			<div class="bar" style="margin-bottom:6px"><input type="button" class="btn" id="${NS}_next" value="${tx('Następny krok', 'Next step')}">
				<span id="${NS}_progress" aria-live="polite"></span></div>
			<table class="vis">
				<tr><th style="width:22%">${tx('Poziom', 'Level')}</th><th>${tx('Zestaw na wioskę', 'Squad per village')}</th><th style="width:22%">${tx('Ile wiosek', 'Villages')}</th></tr>${rows}
			</table>
			${notes.map(n => `<div class="notes">${n}</div>`).join('')}`);
		renderProgress(plan);
		showSettings(false);
		box.css('min-height', box.outerHeight());   // przy ponownym liczeniu strona nie podskakuje
		const panel = $('#' + NS)[0];
		if (panel.getBoundingClientRect().top < 0) { panel.scrollIntoView(); }   // wynik ma być widoczny od razu
	}

	function renderProgress(plan) {
		const el = $('#' + NS + '_progress');
		if (!plan) { el.html('<b>' + tx('Gotowe.', 'Done.') + '</b>'); $(`#${NS}_next, #${NS}_next2`).addClass('btn-disabled'); return; }
		$(`#${NS}_next, #${NS}_next2`).removeClass('btn-disabled');
		const now = plan.steps[plan.at], next = plan.steps[plan.at + (plan.filled ? 1 : 0)];
		const nextText = next ? stepText(plan, next) : tx('koniec', 'end');
		el.html(plan.filled
			? `<b>${tx('Teraz kliknij „Wyślij”', 'Now click “Send”')}</b> (${stepText(plan, now)}). ${tx('Potem', 'Then')}: ${nextText}.`
			: `${tx('Następnie', 'Next')}: <b>${nextText}</b>`);
	}

	// Po kliknięciu „Wyślij” sprawdza przez chwilę, czy gra przyjęła oddziały, i zmienia podpowiedź; nic nie klika
	function showSent(tries) {
		const plan = loadPlan(), last = plan && plan.filled && plan.steps[plan.at];
		if (!last || last.page !== currentPage()) { return; }
		const level = plan.templates[last.tpl].optionId, next = plan.steps[plan.at + 1];
		if (wasSent(level, last.ids) && !stillTicked(level)) {
			$('#' + NS + '_progress').html(`<b>${tx('Wysłane.', 'Sent.')}</b> ` + (next
				? `${tx('Kliknij „Następny krok”', 'Click “Next step”')}: ${stepText(plan, next)}.`
				: tx('To był ostatni krok planu.', 'That was the last step of the plan.')));
		} else if (tries > 0) { setTimeout(() => showSent(tries - 1), 500); }
	}

	// Jeden krok naraz – skrót, „Następny krok” i przycisk pod „Wyślij” nie mogą wypełniać jednocześnie
	async function runStep() {
		if (window[NS + '_busy']) { return; }
		window[NS + '_busy'] = true;
		try { await nextStep(); }
		catch (ex) { notify(NAME + ': ' + (typeof ex === 'string' ? ex : tx('nie udało się wypełnić formularza.', 'the form could not be filled in.'))); console.error(NAME, ex); }
		finally { window[NS + '_busy'] = false; }
	}

	async function calculate() {
		if (window[NS + '_busy']) { return; }
		window[NS + '_busy'] = true;
		storageRemove('plan3');
		$('#' + NS + '_plan').html('<i>' + tx('Wczytuję wojska i liczę…', 'Loading the troops and calculating…') + '</i>');
		try {
			const settings = readPanel(), group = activeGroup();
			const data = await fetchAllPages();
			const plan = await createPlan(data, settings);
			plan.group = group;
			plan.settings = settingsKey(settings);
			savePlan(plan);
			if (!loadPlan()) { throw tx('Brak miejsca w pamięci przeglądarki, więc nie zapisałem planu.', 'No space left in the browser storage, so the plan was not saved.'); }
			renderPlan(plan);
			showGroup(data.villages.length);
		} catch (ex) {
			$('#' + NS + '_plan').html('');
			showSettings(true);
			notify(NAME + ': ' + (typeof ex === 'string' ? ex : tx('nie udało się pobrać danych z gry. Spróbuj ponownie.', 'the game data could not be loaded. Try again.')));
			if (typeof ex !== 'string') { console.error(NAME, ex); }
		} finally {
			window[NS + '_busy'] = false;
		}
	}

	// ---------- Start ----------

	try {
		// skrót wykonany dwa razy tuż po sobie (zdarza się w grze) liczy się jako jedno kliknięcie
		const sinceStart = Date.now() - (window[NS + '_lastRun'] || 0);
		if (sinceStart >= 0 && sinceStart < 1500) { return; }
		window[NS + '_lastRun'] = Date.now();

		// Gra potrafi wyzerować game_data.mode w tle, więc ekran rozpoznajemy też po adresie i treści strony
		const onMassScreen = game_data.screen === 'place' && (game_data.mode === 'scavenge_mass' ||
			/[?&]mode=scavenge_mass(&|$)/.test(location.href) || $('#scavenge_mass_screen').length > 0);
		if (!onMassScreen) {
			const plan = loadPlan();
			location.href = pageUrl(plan && plan.steps[plan.at] ? plan.steps[plan.at].page : 0);
			return;
		}
		const premium = game_data.features && game_data.features.Premium;
		if (!premium || !premium.active) {
			notify(NAME + ': ' + tx('Zbieractwo masowe wymaga aktywnego Konta Premium.', 'Mass Scavenging needs an active Premium Account.'));
			return;
		}

		// panel już otwarty → skrót wykonuje następny krok planu
		if ($('#' + NS).length) {
			if (loadPlan()) { runStep(); }
			else { notify(NAME + ': ' + tx('kliknij „Oblicz zestaw”.', 'click “Calculate”.'), 'InfoMessage'); }
			return;
		}

		storageRemove('plan2');   // plan zapisany przez starsze wersje skryptu
		renderPanel(loadSettings());
		$('#' + NS + '_calc').on('click', calculate);
		// drugi przycisk „Następny krok” tuż pod „Wyślij” gry – po wysłaniu nie trzeba wracać do skrótu na górze
		const sendRow = $('#scavenge_mass_screen .send-row').first();
		if (sendRow.length && !$('#' + NS + '_next2').length) {
			sendRow.after(`<div style="margin:6px 0;text-align:right"><input type="button" class="btn" id="${NS}_next2" value="${NAME}: ${tx('następny krok', 'next step')}"></div>`);
		}
		$(document).off('click.' + NS).on('click.' + NS, `#${NS}_next, #${NS}_next2`, runStep);
		// gra zatrzymuje kliknięcie „Wyślij” u siebie, więc słuchamy, zanim do niej dotrze; tylko po to, żeby zmienić podpowiedź
		document.addEventListener('click', e => { if ($(e.target).closest('#scavenge_mass_screen').length) { showSent(8); } }, true);

		const plan = loadPlan();
		if (plan) {
			const last = plan.steps[plan.at];
			// ostatni krok już wysłany: plan jest zakończony, sprzątamy bez komunikatu
			if (!last || (plan.filled && plan.at === plan.steps.length - 1 && last.page === currentPage() && wasSent(plan.templates[last.tpl].optionId, last.ids))) {
				storageRemove('plan3');
			} else {
				renderPlan(plan);
				const group = activeGroup();
				if (group && plan.group && plan.group.id === group.id) { showGroup(plan.villages); }
				runStep();   // np. po przejściu na następną stronę
			}
		}
	} catch (ex) {
		notify(NAME + ' ' + VERSION + ': ' + tx('błąd', 'error') + ' – ' + (ex && ex.message ? ex.message : ex));
		console.error(NAME, ex);
	}
})();
