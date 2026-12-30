// Tymczasowy podgląd budowy strony rozkazów (do usunięcia). Tylko czyta stronę i pokazuje tekst na ekranie.
(function () {
	const q = s => [...document.querySelectorAll(s)];
	const short = e => e ? e.outerHTML.replace(/ (href|value|onclick|style)="[^"]*"/g, '').replace(/src="[^"]*\/([^"\/]*)"/g, 'src="$1"').replace(/\s+/g, ' ') : 'brak';
	const tag = e => e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + (e.className ? '.' + String(e.className).trim().replace(/\s+/g, '.') : '');
	const rows = q('tr').filter(r => !r.querySelector('tr') && r.querySelector('.quickedit') || (/\d+\|\d+\)/.test(r.textContent) && !r.querySelector('table') && r.children.length > 2));
	const r = rows[0], path = []; for (let e = r; e && e !== document.documentElement; e = e.parentElement) { path.push(tag(e)); }
	const next = r && r.nextElementSibling, table = r && r.closest('table');
	const text = 'PODGLĄD 2\n\n' + [
		location.search.replace(/village=\d+/, ''), 'pasujące wiersze ' + rows.length + ', czas ' + !!document.querySelector('#serverTime') + ' ' + !!document.querySelector('#serverDate'),
		'QUICKEDIT: ' + q('.quickedit').map(short).join(' || ').slice(0, 700), 'DROGA: ' + path.join(' < '),
		'NAGŁÓWEK: ' + short(table && table.querySelector('tr')).slice(0, 300),
		'WIERSZ 1: ' + short(r).slice(0, 1000), 'WIERSZ 2: ' + short(next).slice(0, 700),
		'KONIEC WIERSZA 2: ' + short(next).slice(-250), 'GRUPA: ' + q('select').map(x => short(x).slice(0, 200) + ' w ' + tag(x.parentElement)).join(' || ').slice(0, 500)
	].join('\n\n');
	const box = document.createElement('div');
	box.style.cssText = 'position:fixed;inset:0;z-index:999999;background:#fff;color:#000;font:11px/14px monospace;padding:8px;overflow:auto;white-space:pre-wrap;word-break:break-all;user-select:text;-webkit-user-select:text';
	box.textContent = text;
	const x = document.createElement('button');
	x.textContent = 'Zamknij'; x.style.cssText = 'display:block;margin-top:10px;padding:10px'; x.onclick = () => box.remove();
	box.append(x); document.body.append(box);
})();
