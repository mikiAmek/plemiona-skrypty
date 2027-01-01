/* Numerator Wiosek v1.4.5 • Mavionis
   Podgląd nie zmienia nazw. Każdy krok wymaga osobnego działania użytkownika. */
(function(){
'use strict';
const gd=typeof window==='undefined'?{}:window.game_data||{};
const isPL=/^pl(?:[_-]|$)/i.test(gd.locale||gd.market||'');
const tx=(pl,en)=>isPL?pl:en;
const NS='NumeratorWiosek', V='1.4.5';
	const DEFAULTS = {firstLetter:'A',
		style: 'letters',     // 'letters' – litera grupy + numer; 'textnr' – tekst + numer; 'nr' – tylko numer; 'same' – ta sama nazwa; 'custom' – własny wzór
		text: tx('Wioska','Village'),
		pattern: tx('Wioska {nr}','Village {nr}'),
		digits: 3,
		mode: 'islands',     // 'all' – bez podziału; 'islands' – automatycznie według skupisk; 'rules' – własne strefy
		gap: 10,             // wyspy: maks. odległość między sąsiednimi wioskami (pola)
		rules: '* => 1',
		keep: true,          // true – zostaw istniejące numery; false – przenumeruj od nowa
		origin: 'center',    // kolejność numerów: 'center' – od środka serii; 'point' – od wskazanych współrzędnych
		point: ''            // np. '380|560'
	};

	// ---------- Narzędzia ----------
	const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
	const reEsc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
	const continentOf = v => Math.floor(v.y / 100) * 10 + Math.floor(v.x / 100);
	function groupCode(i) {
		let code = '';
		for (let n = i + 1; n; n = Math.floor((n - 1) / 26)) {
			code = String.fromCharCode(65 + (n - 1) % 26) + code;
		}
		return code;
	}
	function parseRules(text) {
		const rules = [];
		String(text || '').split('\n').forEach((raw, n) => {
			const line = raw.trim();
			if (!line || line.startsWith('#')) { return; }
			const parts = line.split('=>').map(p => p.trim());
			if (parts.length < 2) { throw tx(`Strefa ${n + 1}: brakuje numeru początkowego.`,`Zone ${n + 1}: starting number missing.`); }
			const start = /^\d{1,9}$/.test(parts[1]) ? Number(parts[1]) : -1;
			if (!(start >= 0)) { throw tx(`Strefa ${n + 1}: wpisz numer początkowy, np. 1 albo 101.`,`Zone ${n + 1}: enter a starting number, e.g. 1 or 101.`); }
			const area = parts[0];
			let m, rule;
			if (area === '*') {
				rule = { test: () => true, center: null, desc: tx('pozostałe','remaining villages') };
			} else if ((m = area.match(/^K?(\d{1,2})$/i))) {
				const k = Number(m[1]);
				rule = { test: v => continentOf(v) === k, center: null, desc: `K${k}` };
			} else if ((m = area.match(/^(\d{1,3})\|(\d{1,3})\s+(\d+(?:[.,]\d+)?)$/))) {
				const c = { x: Number(m[1]), y: Number(m[2]) }, r = Number(m[3].replace(',', '.'));
				rule = { test: v => dist(v, c) <= r, center: c, desc: tx(`do ${r} pól od ${c.x}|${c.y}`,`within ${r} fields of ${c.x}|${c.y}`) };
			} else if ((m = area.match(/^(\d{1,3})\|(\d{1,3})\s*[-–\s]\s*(\d{1,3})\|(\d{1,3})$/))) {
				const x1 = Math.min(+m[1], +m[3]), x2 = Math.max(+m[1], +m[3]), y1 = Math.min(+m[2], +m[4]), y2 = Math.max(+m[2], +m[4]);
				rule = { test: v => v.x >= x1 && v.x <= x2 && v.y >= y1 && v.y <= y2, center: { x: (x1 + x2) / 2, y: (y1 + y2) / 2 }, desc: `${x1}|${y1}–${x2}|${y2}` };
			} else {
				throw tx(`Strefa ${n + 1}: uzupełnij obszar – kontynent (np. 63), punkt i promień albo dwa rogi prostokąta (np. 360|540).`,`Zone ${n + 1}: enter a continent, a point and radius, or two rectangle corners.`);
			}
			rules.push(Object.assign(rule, { start, pattern: parts.slice(2).join('=>') || null }));
		});
		if (!rules.length) { throw tx('Wpisz przynajmniej jedną strefę, np. „* => 1”.','Enter at least one zone, e.g. * => 1.'); }
		return rules;
	}

	function zones(villages, rules) {
		const groups = rules.map((r, i) => ({ code:groupCode(i), label: tx(`Strefa ${i + 1} (${r.desc})`,`Zone ${i + 1} (${r.desc})`), start: r.start, pattern: r.pattern, center: r.center, fixed: !!r.center, desc: r.desc, members: [] }));
		const outside = [];
		villages.forEach(v => {
			const i = rules.findIndex(r => r.test(v));
			if (i < 0) { outside.push(v); } else { groups[i].members.push(v); }
		});
		groups.forEach(g => {
			if (!g.center && g.members.length) {
				g.center = { x: g.members.reduce((t, v) => t + v.x, 0) / g.members.length, y: g.members.reduce((t, v) => t + v.y, 0) / g.members.length };
			}
		});
		return { groups: groups.filter(g => g.members.length), outside };
	}

	// ---------- Nazwy ----------
	function formatName(pattern, nr, v, digits) {
		return pattern
			.replace(/\{nr\}/g, String(nr).padStart(digits, '0'))
			.replace(/\{K\}/g, 'K' + continentOf(v))
			.replace(/\{x\}/g, String(v.x))
			.replace(/\{y\}/g, String(v.y));
	}

	// Numer z obecnej nazwy, jeśli nazwa pasuje do wzoru (np. „Wioska 012” → 12)
	function numberFromName(pattern, name, v) {
		const re = new RegExp('^' + reEsc(pattern)
			.replace(/\\\{nr\\\}/g, '(\\d+)')
			.replace(/\\\{K\\\}/g, 'K' + continentOf(v))
			.replace(/\\\{x\\\}/g, String(v.x))
			.replace(/\\\{y\\\}/g, String(v.y)) + '$');
		const m = name.match(re);
		return m ? parseInt(m[1], 10) : null;
	}

	// Wzór nazwy z rodzaju nazwy wybranego w panelu
	function patternOf(s) {
		const text = String(s.text || '').trim();
		if (s.style === 'nr' || s.style === 'letters') { return '{nr}'; }
		if (s.style === 'textnr') { return (text ? text + ' ' : '') + '{nr}'; }
		if (s.style === 'same') { return text; }
		return s.pattern;
	}

function islands(vs,gap){
 const bins=new Map(), parent=vs.map((_,i)=>i);
 function root(i){while(parent[i]!==i){parent[i]=parent[parent[i]];i=parent[i]}return i}
 vs.forEach((v,i)=>{
  const x=Math.floor(v.x/gap),y=Math.floor(v.y/gap);
  for(let a=x-1;a<=x+1;a++)for(let b=y-1;b<=y+1;b++){
   for(const j of bins.get(a+','+b)||[]){
    const u=vs[j];if((u.x-v.x)**2+(u.y-v.y)**2<=gap*gap)parent[root(i)]=root(j);
   }
  }
  const k=x+','+y;if(!bins.has(k))bins.set(k,[]);bins.get(k).push(i);
 });
 const groups=new Map();
 vs.forEach((v,i)=>{const k=root(i);if(!groups.has(k))groups.set(k,[]);groups.get(k).push(v)});
 return [...groups.values()].sort((a,b)=>b.length-a.length||a[0].id-b[0].id);
}
function point(t){
 const m=/^(\d{1,3})\s*\|\s*(\d{1,3})$/.exec(t.trim());
 if(!m)throw Error(tx('Wpisz punkt w formacie 382|610.','Enter coordinates in the format 382|610.'));
 return {x:+m[1],y:+m[2]};
}
function center(vs){return {x:vs.reduce((a,v)=>a+v.x,0)/vs.length,y:vs.reduce((a,v)=>a+v.y,0)/vs.length}}
// Dla ścisłego porządku numer[i] - i musi być niemalejący.
// Zachowujemy najdłuższy taki podciąg i wypełniamy wolne miejsca od lewej.
function orderedNumbers(old,start){
 const tails=[],ends=[],prev=[],keep=new Set();
 old.forEach((n,i)=>{
  if(!Number.isSafeInteger(n)||n-i<start||n+old.length-1-i>999999999)return;
  const d=n-i;let l=0,h=tails.length;
  while(l<h){const mid=(l+h)>>1;if(tails[mid]<=d)l=mid+1;else h=mid}
  prev[i]=ends[l-1];tails[l]=d;ends[l]=i;
 });
 for(let i=ends.at(-1);i!==undefined;i=prev[i])keep.add(i);
 let n=start;
 return old.map((v,i)=>{if(keep.has(i))n=v;return n++});
}
function shiftLetter(code,n){
 if(!n||!/^[A-Z]{1,6}$/.test(code))return code;
 const index=[...code].reduce((a,c)=>a*26+c.charCodeAt(0)-64,0)-1+n;
 return index<0?'':groupCode(index);
}
function offset(s){return /^[A-Z]$/.test(s.firstLetter)&&(s.style==='letters'||s.style==='custom'&&s.pattern.includes('{G}'))?s.firstLetter.charCodeAt(0)-65:0}
// Litera grupy z nazwy zgodnej ze wzorem, np. „A 001” albo „OFF A001 K53”
function letterFromName(pattern,v){
 let first=true;
 const re=reEsc(pattern).replace(/\\\{G\\\}/g,()=>{const g=first?'([A-Z]{1,2})':'[A-Z]{1,2}';first=false;return g})
  .replace(/\\\{nr\\\}/g,'\\d{1,9}').replace(/\\\{K\\\}/g,'K'+continentOf(v)).replace(/\\\{x\\\}/g,v.x).replace(/\\\{y\\\}/g,v.y);
 const m=new RegExp('^'+re+'$').exec(v.name);
 return m?m[1]:'';
}
// Litery z nazw wiosek bez wpisu w rejestrze, przeliczone na układ od A (tak jak code w rejestrze).
// book.old pamięta je z chwili rozpoczęcia planu: przy przerwanej zmianie A → D stare „D 001” to nadal czwarta
// grupa, a „D 001” przejęte lub wpisane później to pierwsza.
function oldLetters(vs,reg,s,pattern,book){
 const shift=offset(s),known=v=>reg[v.id]?.name===v.name&&reg[v.id].code,found=new Map(),counts=new Map();
 for(const v of vs)if(!known(v)){
  const letter=letterFromName(pattern,v);if(!letter)continue;
  found.set(v.id,letter);if(letter.length===1)counts.set(letter,(counts.get(letter)||0)+1);
 }
 // Bez rejestru liczymy od najniższej litery, którą mają co najmniej dwie wioski (jedna może być przejęta)
 const from=vs.some(known)?shift:Math.min(shift,...[...counts].filter(([,n])=>n>1).map(([t])=>t.charCodeAt(0)-65));
 const old={};
 for(const v of vs)if(found.has(v.id)){
  const saved=book.old?.[v.id];
  old[v.id]={name:v.name,base:saved?.name===v.name?saved.base:shiftLetter(found.get(v.id),-from),sure:saved?.name===v.name&&saved.sure};
 }
 return old;
}
function letterGroups(clusters,reg,reset,old){
 const codes=new Map(),used=new Set(),out=new Map();
 if(!reset)for(const members of clusters){
  const votes=new Map();
  for(const v of members){
   const code=reg[v.id]?.name===v.name&&reg[v.id]?.code;
   if(code){codes.set(v.id,code);used.add(code);continue}
   const base=old[v.id]?.base;
   if(base){if(!votes.has(base))votes.set(base,[]);votes.get(base).push(v)}
  }
  for(const [code,list] of votes)if(list.length>=2||members.length===1||list.some(v=>old[v.id].sure)){
   for(const v of list){codes.set(v.id,code);old[v.id].sure=true}
   used.add(code);
  }
 }
 let counter=0;
 for(const members of clusters){
  const known=members.filter(v=>codes.has(v.id));
  let fresh;
  if(!known.length){while(used.has(groupCode(counter)))counter++;fresh=groupCode(counter++);used.add(fresh)}
  for(const v of members){
   let code=codes.get(v.id)||fresh;
   if(!code){
    let best=Infinity;
    for(const u of known){const d=dist(v,u);if(d<best){best=d;code=codes.get(u.id)}}
   }
   if(!out.has(code))out.set(code,{label:tx('Grupa ','Group ')+code,code,start:1,members:[]});
   out.get(code).members.push(v);
  }
 }
 return [...out.values()].sort((a,b)=>a.code.length-b.code.length||a.code.localeCompare(b.code));
}
// Match by membership before assigning free hundred-number ranges.
function stableBlocks(clusters,s,book){
 const owner=new Map(),claimed=new Set(),prev=s.policy==='reset'?{}:book.blocks||{},byId=new Map();
 for(const [code,b] of Object.entries(prev))for(const id of b.ids)byId.set(id,code);
 const gs=clusters.map(members=>({members,blocks:[],votes:new Map()}));
 const proposals=[];
 for(const g of gs){
  for(const v of g.members){const c=byId.get(v.id);if(c)g.votes.set(c,(g.votes.get(c)||0)+1)}
  for(const [c,n] of g.votes)proposals.push({g,c,n});
 }
 for(const {g,c} of proposals.sort((a,b)=>b.n-a.n)){
  if(g.code||claimed.has(c))continue;
  g.code=c;claimed.add(c);
  for(const start of prev[c].starts){if(!owner.has(start)){owner.set(start,g);g.blocks.push(start)}}
 }
 let idx=0;
 for(const g of gs){
  if(!g.code){while(claimed.has(groupCode(idx)))idx++;g.code=groupCode(idx++);claimed.add(g.code)}
  g.label=tx('Grupa ','Group ')+g.code;
 }
 if(s.policy!=='reset'){
  const votes=new Map();
  for(const g of gs)for(const v of g.members){
   const n=numberFromName(patternOf(s),v.name,v);
   if(!n||n>999999900||formatName(patternOf(s),n,v,s.digits)!==v.name)continue;
   const start=1+100*Math.floor((n-1)/100);
   if(!votes.has(start))votes.set(start,new Map());
   const m=votes.get(start);m.set(g,(m.get(g)||0)+1);
  }
  for(const [start,m] of votes)if(!owner.has(start)){
   const [g]=[...m].sort((a,b)=>b[1]-a[1])[0];
   if(!g.blocks.length&&m.get(g)===1&&g.members.length>1)continue;
   owner.set(start,g);g.blocks.push(start);
  }
 }
 let free=1;
 for(const g of gs){
  while(g.blocks.length*100<g.members.length){
   while(owner.has(free))free+=100;
   owner.set(free,g);g.blocks.push(free)
  }
  g.blocks.sort((a,b)=>a-b);g.start=g.blocks[0];
  g.at=i=>g.blocks[Math.floor((i-1)/100)]+(i-1)%100;
  const rank=new Map(g.blocks.map((b,i)=>[b,i*100]));
  g.rank=n=>{const b=1+100*Math.floor((n-1)/100);return rank.has(b)?rank.get(b)+n-b+1:null};
 }
 return gs;
}
function validateFormat(s){
 if(s.style==='same'&&/\{(nr|G)\}/.test(s.text))throw Error(tx('Ta sama nazwa nie może zawierać {nr} ani {G}. Wybierz własny wzór.','The same name cannot contain {nr} or {G}. Choose a custom pattern.'));
 if(s.style==='custom'){
  if(!s.pattern.trim())throw Error(tx('Wpisz wzór lub kliknij przykład, np. Wioska {nr}.','Type a pattern or click an example, e.g. Village {nr}.'));
  if((s.pattern.match(/\{nr\}/g)||[]).length>1)throw Error(tx('Numer {nr} można wstawić tylko raz.','Use the number tag {nr} only once.'));
  if(!/\{(?:G|nr|K|x|y)\}/.test(s.pattern)&&!/[{}]/.test(s.pattern)&&s.mode!=='rules')throw Error(tx('Dodaj {nr} lub współrzędne. Jeśli wszystkie wioski mają mieć tę samą nazwę, wybierz „Ta sama nazwa”.','Add {nr} or coordinates. For identical names, choose “Same name for all”.'));
 }
 if(s.style==='textnr'&&/[{}]/.test(s.text))throw Error(tx('Znaczniki wpisz we własnym wzorze.','Use custom patterns for tags.'));
 if(s.style==='custom'&&(!s.pattern.trim()||/[{}]/.test(s.pattern.replace(/\{(?:G|nr|K|x|y)\}/g,''))||(s.pattern.match(/\{nr\}/g)||[]).length>1))throw Error(tx('Sprawdź wzór i znaczniki.','Check the pattern and tags.'));
}
// Plan przerwany w połowie: jeśli ustawienia i wioski są te same, a każda nazwa jest początkowa albo docelowa,
// liczymy go od nowa z nazw początkowych, więc wychodzi dokładnie ten sam.
function startedPlan(input,s,book){
 const start=book.start,names=start?.names;
 if(!names||start.key!==JSON.stringify(s)||Object.keys(names).length!==input.length)return null;
 if(!input.every(v=>Array.isArray(names[v.id])&&typeof names[v.id][0]==='string'&&names[v.id].includes(v.name)))return null;
 try{
  const saved=JSON.parse(start.book);
  return saved&&typeof saved==='object'?{...saved,centers:book.centers}:null;
 }catch{return null}
}
function makePlan(input,s,book={}){
 const saved=startedPlan(input,s,book);
 if(!saved)return numberVillages(input,s,book);
 const current=new Map(input.map(v=>[v.id,v.name]));
 return {...numberVillages(input.map(v=>({...v,name:book.start.names[v.id][0]})),s,saved,current),start:book.start};
}
// limited = numery strefy muszą się zmieścić przed następną strefą; włączamy to dopiero, gdy bez tego nazwy się powtarzają
function numberVillages(input,s,book,current,limited=false){
 validateFormat(s);const vs=input.slice().sort((a,b)=>a.id-b.id),reg=book.reg||{},centers={...book.centers},warnings=[],notes=[];
 if(!vs.length)throw Error(tx('Brak wiosek.','No villages found.'));
 const same=s.style==='same',letter=s.style==='letters'||(s.style==='custom'&&s.pattern.includes('{G}'));
 if(!same&&(!Number.isInteger(s.digits)||s.digits<1||s.digits>6))throw Error(tx('Wybierz od 1 do 6 cyfr.','Choose between 1 and 6 digits.'));
 if(!same&&s.mode==='islands'&&!(s.gap>=1&&s.gap<=1500))throw Error(tx('Odległość musi wynosić od 1 do 1500 pól.','Distance must be between 1 and 1500 fields.'));
 if(same&&!s.text.trim())throw Error(tx('Podaj nazwę.','Enter a name.'));
 const reset=s.policy==='reset',strict=s.policy==='order';
 // Numer z nazwy w innym formacie, np. „Wieś 024”. Ten sam tekst muszą mieć co najmniej dwie wioski,
 // inaczej to przypadkowa liczba („Co? Minus 100”). Kontynent i współrzędne pomijamy.
 const oldNumber=new Map(),byText=new Map();
 for(const v of vs){
  const m=/^(.*\s)?(\d{1,9})$/.exec(v.name.replace(/\s*(\(\d+\|\d+\)|\bK\d+\b)/g,''));
  if(m){const t=m[1]||'';if(!byText.has(t))byText.set(t,[]);byText.get(t).push([v.id,+m[2]])}
 }
 for(const list of byText.values())if(list.length>1)for(const [id,n] of list)oldNumber.set(id,n);
 // numer rozpoznany, gdy zaczynano plan, zostaje: po przerwaniu może już nie być drugiej wioski z tym tekstem
 const nums={};
 for(const v of vs){
  const saved=book.nums?.[v.id];
  if(!oldNumber.has(v.id)&&saved?.name===v.name)oldNumber.set(v.id,saved.nr);
  if(oldNumber.has(v.id))nums[v.id]={name:v.name,nr:oldNumber.get(v.id)};
 }
 let groups,outside=[],old=book.old;
 if(same||s.mode==='all')groups=[{members:vs,label:tx('Wszystkie','All'),start:1,code:'A'}];
 else if(s.mode==='rules')({groups,outside}=zones(vs,parseRules(s.rules)));
 else{
  const clusters=islands(vs,s.gap);
  if(letter){
   const pattern=s.style==='letters'?'{G} {nr}':s.pattern;
   old=oldLetters(vs,reg,s,pattern,book);
   groups=letterGroups(clusters,reg,reset,old);
  }
  else{
   groups=stableBlocks(clusters,s,book);
  }
 }
 if(!groups.length)throw Error(tx('Żadna wioska nie pasuje do stref.','No villages match these zones.'));
 const rows=[],summary=[],blocks={},taken=new Map();
 const shared=groups[0].blocks&&s.policy==='keep';
 const own=v=>reg[v.id]?.name===v.name;
 if(shared)for(const v of [...vs].sort((a,b)=>own(b)-own(a)||a.id-b.id)){
  const pat=patternOf(s),n=numberFromName(pat,v.name,v);
  if(n>0&&n<=999999999&&formatName(pat,n,v,s.digits)===v.name&&!taken.has(n))taken.set(n,v.id);
 }
 let extra=Math.max(-99,...groups.flatMap(g=>g.blocks||[]))+100;
 // dokłada grupie wolne setki, gdy numer nie mieści się w tych, które już ma
 const fit=(g,n)=>{while(n>g.blocks.length*100){if(extra>999999900)throw Error(tx('Brak wolnego zakresu.','No range available.'));g.blocks.push(extra);extra+=100}};
 for(const c of Object.keys(s.points||{}))if(!groups.some(g=>g.code===c))notes.push(tx('Brak grupy dla punktu: ','No matching group for point: ')+shiftLetter(c,offset(s)));
 // Ostatni numer strefy: zanim zacznie się następna strefa, w której mogłyby wyjść te same nazwy.
 // Inna litera, inny kontynent albo pełne współrzędne w nazwie nie kolidują.
 const fullPattern=g=>(g.pattern||(s.style==='letters'?'{G} {nr}':patternOf(s))).replaceAll('{G}',shiftLetter(g.code,offset(s)));
 const clash=(a,b)=>{
  const p=fullPattern(a);
  if(p!==fullPattern(b)||p.includes('{x}')&&p.includes('{y}'))return false;
  return !p.includes('{K}')||a.members.some(v=>b.members.some(u=>continentOf(u)===continentOf(v)));
 };
 const limits=new Map(groups.map(g=>[g,!limited?999999999:Math.min(1e9,...groups.filter(o=>o.start>g.start&&clash(g,o)).map(o=>o.start))-1]));
 const last=g=>limits.get(g);
 groups.forEach((g,i)=>{
  const baseCode=g.code||groupCode(i),code=shiftLetter(baseCode,offset(s)),key=g.blocks?'blocks-'+baseCode:s.mode+'-'+baseCode+(g.desc?'-'+g.desc:'');
  if(g.blocks)blocks[code]={ids:g.members.map(v=>v.id),starts:g.blocks};
  const pattern=(g.pattern||(s.style==='letters'?'{G} {nr}':patternOf(s))).replaceAll('{G}',code);
  const noNum=same||!pattern.includes('{nr}');
  if(!same&&(!pattern.trim()||/[{}]/.test(pattern.replace(/\{(?:nr|K|x|y)\}/g,''))||(pattern.match(/\{nr\}/g)||[]).length>1))throw Error(tx('Sprawdź wzór i znaczniki. Użyj {nr} najwyżej raz.','Check the pattern and tags. Use {nr} at most once.'));
  const custom=s.points?.[baseCode];
  const anchor=noNum?center(g.members):custom?point(custom):s.origin==='point'?point(s.point):
   (g.fixed&&g.center)||(!reset&&!s.recenter&&(!g.blocks||g.votes.size)&&centers[key])||g.center||center(g.members);
  if(!noNum&&!custom&&s.origin!=='point')centers[key]=anchor;
  const members=g.members.slice().sort((a,b)=>dist(a,anchor)-dist(b,anchor)||a.id-b.id);
  const old=members.map(v=>{
   if(noNum||reset)return null;
   const n=numberFromName(pattern,v.name,v);
   return Number.isSafeInteger(n)&&n>=(shared?1:g.start)&&n<=last(g)&&formatName(pattern,n,v,s.digits)===v.name?n:null;
  });
  // brak miejsca przed następną strefą: numery od początku strefy
  const tight=list=>list.at(-1)>last(g)?orderedNumbers(old.map(()=>null),g.start):list;
  let nums=[];
  if(noNum)nums=members.map(()=>null);
  else if(strict)nums=g.blocks?orderedNumbers(old.map(n=>n==null?null:g.rank(n)),1).map(n=>{fit(g,n);return g.at(n)}):tight(orderedNumbers(old,g.start));
  else{
   const used=new Set();
   function take(j,n){if(Number.isSafeInteger(n)&&n>=(shared?1:g.start)&&(!g.blocks||shared&&taken.get(n)===members[j].id||g.rank(n)!=null)&&n<=999999999&&!used.has(n)&&(!shared||!taken.has(n)||taken.get(n)===members[j].id)&&nums[j]===undefined){nums[j]=n;used.add(n);if(shared)taken.set(n,members[j].id)}}
   if(!reset){
    members.forEach((v,j)=>{if(reg[v.id]?.name===v.name)take(j,old[j])});
    old.forEach((n,j)=>take(j,n));
    members.forEach((v,j)=>{const r=reg[v.id];if(r?.name===v.name&&r.nr<=last(g))take(j,r.nr)});
    members.forEach((v,j)=>{const n=oldNumber.get(v.id);if(old[j]==null&&reg[v.id]?.name!==v.name&&n!=null&&n<=last(g)&&(g.blocks||n<g.start+100*Math.ceil(members.length/100)))take(j,n)});
   }
   let n=g.blocks?1:g.start;const at=g.at||((k)=>k);
   members.forEach((v,j)=>{if(nums[j]===undefined){while(true){
    if(g.blocks)fit(g,n);
    if(!used.has(at(n))&&(!shared||!taken.has(at(n))))break;n++
   }nums[j]=at(n++);if(shared)taken.set(nums[j],v.id);}});
  }
  const first=rows.length;
  members.forEach((v,j)=>{
   const nr=nums[j],target=formatName(same?s.text.trim():pattern,nr,v,s.digits);
   const problem=target.length>v.maxLen?tx('Za długa','Too long'):!noNum&&!(Number.isInteger(nr)&&nr>=0&&nr<=999999999)?tx('Numer poza zakresem','Number out of range'):'';
   const name=current?.get(v.id)??v.name;
   rows.push({...v,name,old:name,target,code,baseCode,nr,problem,group:i,letter:letter&&s.mode==='islands'});
  });
  const shifted=rows.slice(first).filter(r=>r.target!==r.old&&(/\d/.test(r.old)||reg[r.id])).length;
  if(shifted&&!same)warnings.push(tx('grupa ','group ')+code+' '+shifted);
  summary.push({code,baseCode,label:letter&&s.mode==='islands'?tx('Grupa ','Group ')+code:s.mode==='rules'&&letter?code+' · '+g.label:g.label,count:members.length,anchor,numbered:!noNum});
 });
 if(!same){
  const counts=new Map();
  for(const name of [...outside.map(v=>v.name),...rows.map(r=>r.problem?r.old:r.target)])counts.set(name,(counts.get(name)||0)+1);
  for(const r of rows)if(!r.problem&&counts.get(r.target)>1)r.problem=tx('Powtórzenie','Duplicate');
 }
 if(warnings.length)warnings.splice(0,warnings.length,tx('Zmienią się nazwy z numerem: ','Numbered names to change: ')+warnings.slice(0,9).join(', ')+(warnings.length>9?' …':''));
 const problems=list=>list.filter(r=>r.problem).length;
 if(!limited&&s.mode==='rules'&&problems(rows)){
  const other=numberVillages(input,s,book,current,true);
  if(problems(other.rows)<problems(rows))return other;
 }
 const start={key:JSON.stringify(s),names:Object.fromEntries(vs.map(v=>[v.id,[v.name,v.name]])),book:JSON.stringify({...book,start:undefined})};
 for(const r of rows)start.names[r.id][1]=r.target;
 return {start,rows,summary,old,nums,blocks:groups[0].blocks?blocks:book.blocks,centers,warnings:[...notes,...warnings],outside,same};
}


// Panel i integracja z grą
const game=window.game_data,$=window.jQuery||window.$;
if(!game||!$)return alert(tx('Uruchom w przeglądzie wiosek.','Run this in the village overview.'));
const url=new URL(location.href),q=url.searchParams;
const activeGroup=q.get('group')??game.group_id??document.querySelector('strong.group-menu-item[data-group-id]')?.dataset.groupId;
if(q.get('screen')!=='overview_villages'||q.get('page')!=='-1'||(!document.querySelector('.quickedit-vn')&&q.get('mode')!=='prod')){
 const u=new URL('/game.php',location.href);
 u.search=new URLSearchParams({village:game.village.id,screen:'overview_villages',mode:'prod',page:-1});
 u.searchParams.set('group',0); // plan wymaga wszystkich wiosek
 if(+game.player.sitter)u.searchParams.set('t',game.player.id);
 location.href=u.href;return;
}
if(document.getElementById(NS)){
 if(window.NW144)window.NW144();else alert(tx('Odśwież stronę przed zmianą wersji.','Reload the page before switching versions.'));
 return;
}
const host=document.querySelector('#content_value,#mobileContent');
if(!host)return alert(tx('Nie znaleziono przeglądu.','Village overview not found.'));
const prefix=NS+'_'+game.player.id+'_',scope=location.hostname+'|'+game.player.id;
function get(k,d){
 const t=localStorage.getItem(prefix+k);
 if(t===null)return d;
 try{return JSON.parse(t)}catch{throw Error(tx('Uszkodzony zapis: ','Invalid stored data: ')+k)}
}
function readBook(){const b=get('book136',null);return {centers:{},...(b&&!Array.isArray(b)&&typeof b==='object'?b:{}),reg:b?.reg&&typeof b.reg==='object'&&!Array.isArray(b.reg)?b.reg:{}}}
const pageStart=performance.timeOrigin||Date.now(),ownChanges=new Map();
function assertFresh(rows){
 const history=get('confirmed138',{})||{};
 for(const r of rows){
  const hit=history[r.id];
  if(hit&&hit.time>=pageStart&&hit.name!==r.name&&ownChanges.get(r.id)!==hit.token)
    throw Error(tx('Inna karta zmieniła nazwę. Odśwież stronę.','Another tab changed a name. Reload this page.'));
 }
}
function put(k,v){
 const str=JSON.stringify(v);
 try{localStorage.setItem(prefix+k,str);if(localStorage.getItem(prefix+k)!==str)throw Error()}
 catch{throw Error(tx('Nie udało się potwierdzić zapisu ','Could not verify the saved data for ')+k+tx('. Sprawdź pamięć i przelicz plan.','. Check browser storage and preview again.'))}
}
const root=document.createElement('div');root.id=NS;
const find=k=>root.querySelector('[data-id="'+k+'"]');
const options=a=>a.map(([v,t])=>'<option value="'+esc(v)+'">'+esc(t)+'</option>').join('');
const btn=(id,t)=>'<button type="button" class="btn" data-id="'+id+'">'+t+'</button>';
const choices=(key,items)=>'<span class="nwchoices">'+items.map(([v,t])=>'<label><input type="radio" name="nw144_'+key+'" data-choice="'+key+'" value="'+v+'"> '+t+'</label>').join('')+'<select hidden data-id="'+key+'">'+options(items)+'</select></span>';
const line=(key,title,html)=>'<div class="nwline" data-line="'+key+'"><b>'+title+'</b><div>'+html+'</div></div>';
const head=t=>'<div class="nwhead">'+t+'</div>';
const samplePatterns=[DEFAULTS.pattern,'{nr} {K}','OFF {nr}','{G}{nr}','{nr} ({x}|{y})'];
const tagsHelp='<div data-id="tags" class="nwguide"><div>'+tx('Wpisz własny tekst, np. „Wioska ”, i kliknij znacznik. Wstawisz go w miejscu kursora. Spacje i znaki wpisujesz samodzielnie.','Type your own text, e.g. “Village ”, then click a tag to insert it at the cursor. Include your own spaces and punctuation.')+'</div>'+
 '<div class="nwtags">'+['nr','G','K','x','y'].map((t,i)=>'<button type="button" class="btn" data-tag="{'+t+'}">{'+t+'} '+tx(['Numer','Litera grupy','Kontynent','Wsp. X','Wsp. Y'],['Number','Group letter','Continent','X coord.','Y coord.'])[i]+'</button>').join('')+'</div>'+
 '<b>'+tx('Przykłady · kliknij, aby zastąpić cały wzór','Examples · click to replace the entire pattern')+'</b><div class="nwpresets" data-id="presets"></div>'+
 '<small>'+tx('Limit 32 znaków dotyczy gotowej nazwy. „Podgląd” pokaże plan bez zmiany nazw.','Each final name can have up to 32 characters. Preview shows the plan without renaming any villages.')+'</small></div>';
const modes=[
 ['keep',tx('Zachowaj obecne numery','Keep existing numbers'),tx('Zachowaj pasujące numery. Nowym wioskom nadaj pierwsze wolne numery.','Keep matching numbers. Give new villages the first available numbers.')],
 ['order',tx('Dopasuj numery do odległości','Adjust numbers by distance'),tx('Uporządkuj numery od najbliższej do najdalszej wioski, zmieniając jak najmniej istniejących numerów.','Number villages from nearest to farthest, keeping as many existing numbers as possible.')],
 ['reset',tx('Ponumeruj wszystko od nowa','Renumber all villages'),tx('Zignoruj dotychczasowe numery i nadaj je kolejno według wybranych ustawień.','Ignore existing numbers and assign new ones in sequence using your settings.')]
];
const configHTML=tx('<details open data-id="config"><summary>Ustawienia numeracji</summary>','<details open data-id="config"><summary>Numbering settings</summary>')+head(tx('Nazwy wiosek','Village names'))+
line('style',tx('Rodzaj nazwy','Name format'),choices('style',[['letters',tx('Litera grupy + numer','Group letter + number')],['textnr',tx('Tekst + numer','Text + number')],['nr',tx('Tylko numer','Number only')],['same',tx('Ta sama nazwa','Same name for all')],['custom',tx('Własny wzór','Custom pattern')]]))+
line('props',tx('Ustawienia nazwy','Name settings'),'<label>'+tx('Zacznij od litery','Start with letter')+' <select data-id="firstLetter">'+options(Array.from({length:26},(_,i)=>[groupCode(i),groupCode(i)]))+'</select></label>'+tx('<label>Tekst <input data-id="text" maxlength="32" size="16"></label><label>Wzór <input data-id="pattern" size="32" placeholder="Wioska {nr}"></label><label>Cyfry numeru <select data-id="digits">','<label>Text <input data-id="text" maxlength="32" size="16"></label><label>Pattern <input data-id="pattern" size="32" placeholder="Village {nr}"></label><label>Minimum digits <select data-id="digits">')+options([1,2,3,4,5,6].map(n=>[n,n+' → '+String(1).padStart(n,'0')]))+'</select></label><small data-id="letterHelp"></small>'+tagsHelp)+
'<div class="nwex" data-id="example"></div><section data-id="groups">'+head(tx('Podział geograficzny wiosek','Geographic grouping'))+'<small data-id="geoHint"></small>'+
line('mode',tx('Podział','Grouping'),choices('mode',[['all',tx('Bez podziału','No groups')],['islands',tx('Automatycznie według skupisk','Automatic clusters')],['rules',tx('Własne strefy','Custom zones')]])+
tx('<label>Odległość do <input data-id="gap" size="4"> pól</label><div data-id="zones"><small>Wioska trafia do pierwszej pasującej strefy od góry. Strzałkami zmienisz kolejność. „Pozostałe” zostaw na końcu.</small><small><b>Od numeru</b> wyznacza początek numeracji strefy. <b>Wzór</b> zmienia nazwy tylko w tej strefie. Zostaw puste pole, aby użyć ustawień głównych.</small><small>Przy 3 cyfrach i starcie od 1 wpisz <b>OFF {nr}</b>, aby uzyskać <b>OFF 001</b>.</small><div data-id="zoneRows"></div>','<label>Maximum distance <input data-id="gap" size="4"> fields</label><div data-id="zones"><small>Each village goes to the first matching zone. Use the arrows to reorder zones. Keep Remaining villages last.</small><small><b>Start at</b> sets the first number for this zone. <b>Pattern</b> applies only to this zone. Leave it blank to use the main settings.</small><small>With 3 digits and a start of 1, enter <b>OFF {nr}</b> to get <b>OFF 001</b>.</small><div data-id="zoneRows"></div>')+btn('add',tx('+ Dodaj strefę','+ Add zone'))+'</div>')+
line('origin',tx('Od czego rozpocząć numerację?','Where should numbering start?'),choices('origin',[['center',tx('Od środka grupy','From group centre')],['point',tx('Od wybranych współrzędnych','From selected coordinates')]])+'<small data-id="orderHint"></small>'+
tx('<label>Punkt <input data-id="point" size="9" placeholder="382|610"></label>','<label>Point <input data-id="point" size="9" placeholder="382|610"></label>')+btn('here',tx('Bieżąca','Current village'))+tx('<label><input type="checkbox" data-id="recenter"> Przelicz środki grup<small>Po zdobyciu lub utracie wiosek nowy środek może zmienić kolejność numeracji. Aby zachować dotychczasowe numery, zostaw to pole puste i wybierz „Zachowaj numery”.</small></label>','<label><input type="checkbox" data-id="recenter"> Recalculate group centres<small>After you gain or lose villages, a new centre may change the numbering order. To keep existing numbers, leave this unchecked and select “Keep numbers”.</small></label>')+'<details data-id="individual"><summary data-id="originsTitle"></summary><small>'+tx('Wpisz współrzędne tylko w wybranych wierszach. Puste pole oznacza ustawienie domyślne. Kliknij „Podgląd”, aby sprawdzić kolejność.','Enter coordinates only in the rows you want to override. Leave a field blank to use its default. Click Preview to check the order.')+'</small><div data-id="origins"></div></details>')+
'<div data-id="numbers">'+head(tx('Co zrobić z obecnymi numerami?','What should happen to existing numbers?'))+
'<div class="nwpolicies" data-line="policy">'+modes.map(([v,title,hint])=>'<label><input type="radio" name="nw144_policy" data-choice="policy" value="'+v+'"><span><b>'+title+'</b><small>'+hint+'</small></span></label>').join('')+'<select data-id="policy" aria-describedby="nwPolicyHint" aria-label="'+tx('Tryb numeracji','Numbering mode')+'">'+options(modes)+'</select><small id="nwPolicyHint" data-id="policyHint" aria-live="polite"></small></div></div></section></details>';
root.innerHTML='<style>'+
'#NumeratorWiosek .nwpoints{max-width:680px;background:#fcf1d8;border:1px solid #d5b579;margin:4px 0}#NumeratorWiosek .nwprow{display:grid;grid-template-columns:12% 13% 36% 39%;align-items:center;padding:3px 6px;border-bottom:1px solid #dfc997}#NumeratorWiosek .nwphead{background:#e5cc96;padding:6px}#NumeratorWiosek input[data-origin],#NumeratorWiosek textarea{color:#301e0a;background:#fffaf0;border:1px solid #a68a5d}#NumeratorWiosek input[data-origin]{width:85px}#NumeratorWiosek [data-id=bar]{accent-color:#658440}@container(max-width:620px){#NumeratorWiosek .nwprow{grid-template-columns:22% 24% 54%}#NumeratorWiosek .nwprow>:last-child{grid-column:1/-1}#NumeratorWiosek .nwphead>:last-child{display:none}#NumeratorWiosek .nwprow input[data-origin]{width:50%}}'+

'#NumeratorWiosek .nwguide{line-height:1.55;padding:6px 0 2px}#NumeratorWiosek .nwtags{display:flex;flex-wrap:wrap;margin:3px 0 7px;gap:2px}#NumeratorWiosek .nwpresets{display:flex;flex-wrap:wrap;margin:3px 0;gap:4px}#NumeratorWiosek .nwpresets button{display:inline-flex;flex-wrap:wrap;gap:5px;align-items:center;text-align:left;background:#fff3d4;color:#613a12;border:1px solid #c5a36d;border-radius:3px;cursor:pointer;margin:0;padding:5px 7px;font:12px Verdana}#NumeratorWiosek .nwpresets button:hover{background:#ffdf91}#NumeratorWiosek .nwpresets strong{color:#35531c}#NumeratorWiosek input[data-id=pattern],#NumeratorWiosek select[data-id=digits]{background:#fffaf0;color:#321b0d;min-height:28px;max-width:calc(100% - 5px)}#NumeratorWiosek .nwex{line-height:1.55}'+

'#NumeratorWiosek{background:#f4e4bc;border:1px solid #b69b63;padding:6px;margin:6px 0;font:12px Verdana,sans-serif;color:#382819;overflow-wrap:anywhere;container-type:inline-size}'+
'#NumeratorWiosek *{box-sizing:border-box;max-width:100%}#NumeratorWiosek [hidden]{display:none!important}'+
'#NumeratorWiosek .nwhead{font-weight:bold;background:linear-gradient(#ecd7a8,#cfae71);padding:5px}'+
'#NumeratorWiosek .nwgrid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:7px}'+
'#NumeratorWiosek :is(label,summary,details){display:block;margin:5px 0;white-space:normal}#NumeratorWiosek summary{display:list-item;cursor:pointer;font-weight:bold}'+
'#NumeratorWiosek :is(input,select,button){padding:4px;margin:2px;font-size:12px}#NumeratorWiosek button:disabled{opacity:.55}'+
'#NumeratorWiosek table{width:100%;table-layout:fixed;border-collapse:collapse;font:12px Verdana}#NumeratorWiosek :is(td,th){white-space:normal;padding:5px;text-align:left}'+
'#NumeratorWiosek th{position:sticky;top:0;background:#e1c98f}#NumeratorWiosek .nwlist{max-height:320px;overflow:auto}'+
'#NumeratorWiosek:has([data-id=view][hidden]) .nwact{position:static}#NumeratorWiosek .nwact{background:#f6e8c5;border-top:1px solid #ae9159;padding:6px;position:sticky;bottom:0;z-index:3}'+
'#NumeratorWiosek .nwwarn{color:#8f270b;font-weight:bold}#NumeratorWiosek .sel{background:#e2eccb}'+
'@container(max-width:850px){#NumeratorWiosek .nwgrid{grid-template-columns:1fr}}'+
'@container(max-width:540px){#NumeratorWiosek button{min-height:44px}#NumeratorWiosek .nwlist{max-height:235px}#NumeratorWiosek thead{display:none}#NumeratorWiosek tr{display:grid;grid-template-columns:1fr 1fr;border-bottom:1px solid #cbb27d}#NumeratorWiosek td{display:block}#NumeratorWiosek td:nth-child(3):before{content:"→ "}}'+
'#NumeratorWiosek .nwline{display:grid;grid-template-columns:140px minmax(0,1fr);background:#f9edcf99;border-bottom:1px solid #dfc997}#NumeratorWiosek .nwline>b{padding:10px 6px;border-right:1px solid #dfc997}#NumeratorWiosek .nwline>div{padding:5px 8px}#NumeratorWiosek .nwline label{display:inline-flex;align-items:center;gap:4px;flex-wrap:wrap;margin:2px 12px 2px 0;cursor:pointer}#NumeratorWiosek .nwchoices{display:flex;flex-wrap:wrap;gap:5px}#NumeratorWiosek label:has(input:checked){font-weight:bold;color:#58330b}#NumeratorWiosek .nwex{background:#fff3d4;color:#36571e;font-weight:bold;padding:9px;margin:6px 0;border:1px solid #d6b77d}#NumeratorWiosek small{display:block;color:#70552f;padding:4px}#NumeratorWiosek input[type=radio]{accent-color:#875223}@container(max-width:620px){#NumeratorWiosek .nwline{display:block}#NumeratorWiosek .nwline>b{display:block;padding:6px 7px 0;border:0}}'+
'@container(max-width:620px){#NumeratorWiosek :is(.nwline label,button,input:not([type=checkbox],[type=radio]),select,summary){min-height:44px}#NumeratorWiosek [data-index]{border:1px solid #c9ab72;margin:5px 0;padding:6px;background:#fff2cf}#NumeratorWiosek [data-index] label{display:flex;justify-content:space-between}}'+
'#NumeratorWiosek{color-scheme:light}#NumeratorWiosek :is(select,option,optgroup){background-color:#fffaf0!important;color:#301e0a!important;color-scheme:light}#NumeratorWiosek [data-index]{border-top:1px solid #dfc997;padding-top:4px}#NumeratorWiosek label:has([data-id=recenter]) small{flex-basis:100%;padding:0 0 2px 20px}'+
'#NumeratorWiosek .nwpolicies label{display:flex;align-items:flex-start;gap:7px;cursor:pointer;background:#f9edcf99;border-bottom:1px solid #dfc997;padding:7px 10px;min-height:44px;box-sizing:border-box}#NumeratorWiosek .nwpolicies input{margin:2px 0 0;flex-shrink:0}#NumeratorWiosek .nwpolicies small{padding:3px 0 0;font-weight:normal;line-height:1.35}'+
'#NumeratorWiosek .nwpolicies{display:grid;grid-template-columns:repeat(3,minmax(0,1fr))}#NumeratorWiosek .nwpolicies label{margin:0;border:1px solid #d5bc87;padding:10px 8px}#NumeratorWiosek .nwpolicies label:has(:checked){background:#ffe5a7}#NumeratorWiosek .nwpolicies>select,#NumeratorWiosek .nwpolicies>small{display:none}@container(max-width:740px){#NumeratorWiosek .nwpolicies{display:block;padding:6px}#NumeratorWiosek .nwpolicies label{display:none}#NumeratorWiosek .nwpolicies>select{display:block;width:100%;margin:0;min-height:44px;font-size:16px}#NumeratorWiosek .nwpolicies>small{display:block;padding:6px 0;font-size:12px}}'+
tx('</style><div class="nwhead">Numerator wiosek ','</style><div class="nwhead">Village Numbering ')+V+' · <span data-id="info"></span></div>'+
configHTML+
tx('<details data-id="copies"><summary>Kopie i przywracanie</summary><select data-id="backup"></select>','<details data-id="copies"><summary>Backups and restore</summary><select data-id="backup"></select>')+btn('restore',tx('Podgląd przywracania','Preview restore'))+btn('export',tx('Pokaż JSON','Show JSON'))+btn('import',tx('Wczytaj JSON do podglądu','Preview JSON'))+
tx('<textarea data-id="json" rows="3" style="width:100%" placeholder="Wklej kopię JSON"></textarea></details>','<textarea data-id="json" rows="3" style="width:100%" placeholder="Paste a JSON backup"></textarea></details>')+
'<div data-id="warning" class="nwwarn"></div><div data-id="view" hidden><div class="nwhead" data-id="summary"></div>'+
tx('Zakres <select data-id="filter"></select><input data-id="search" placeholder="Nazwa lub x|y"><label style="display:inline"><input type="checkbox" data-id="only" checked> Tylko do zmiany i błędy</label>','Scope <select data-id="filter"></select><input data-id="search" placeholder="Name or x|y"><label style="display:inline"><input type="checkbox" data-id="only" checked> Pending changes and errors only</label>')+
tx('<div class="nwlist"><table class="vis"><thead><tr><th>Wioska</th><th>Obecna nazwa</th><th>Nowa nazwa</th><th>Stan</th></tr></thead><tbody data-id="rows"></tbody></table></div>','<div class="nwlist"><table class="vis"><thead><tr><th>Village</th><th>Current name</th><th>New name</th><th>Status</th></tr></thead><tbody data-id="rows"></tbody></table></div>')+btn('more',tx('Pokaż kolejne 150','Show next 150'))+'</div>'+
'<div class="nwact"><div data-id="msg" class="nwwarn" role="status"></div><b data-id="target"></b><br>'+btn('preview',tx('Podgląd','Preview'))+btn('next',tx('Zmień następną','Rename next'))+btn('skip',tx('Pomiń','Skip'))+
'<span data-id="progress"></span> <progress hidden data-id="bar" value="0" max="1" style="width:90px;height:9px"></progress></div>';
host.prepend(root);
const message=t=>find('msg').textContent=String(t?.message||t||'');
let plan=null,busy=false,next=null,limit=150,backups=[],settings,zlist,held=false,presses=0,usedPress=0;
const cache=new Map();
const val=k=>find(k).value.trim();
function invalidate(){
 find('config').querySelector('summary').textContent=tx('Ustawienia numeracji','Numbering settings');
 plan=null;next=null;find('view').hidden=true;
 for(const k of ['warning','target','progress'])find(k).textContent='';
 find('bar').hidden=true;find('bar').value=0;find('next').textContent=tx('Zmień następną','Rename next');
 find('next').disabled=find('skip').disabled=true;message(tx('Kliknij „Podgląd”.','Click Preview.'));
}
function flags(){
 const style=val('style'),same=style==='same',custom=style==='custom',pattern=val('pattern'),zone=val('mode')==='rules';
 const groups=!same&&(!custom||pattern.includes('{nr}')||pattern.includes('{G}')||zone);
 const numbered=groups&&(!custom||pattern.includes('{nr}')||zone&&zlist.some(z=>z.pattern?.includes('{nr}')));
 return {same,custom,groups,numbered,zone,style};
}
// „Litera grupy + numer” wymaga podziału, bo inaczej każda wioska dostałaby tę samą literę
let restoreAll=false;
function matchMode(){
 const letters=val('style')==='letters';
 if(letters&&val('mode')==='all'){find('mode').value='islands';restoreAll=true}
 else if(!letters&&restoreAll){find('mode').value='all';restoreAll=false}
 root.querySelector('[data-choice="mode"][value="all"]').parentElement.hidden=letters;
}
function sync(){
 matchMode();
 const {same,custom,groups,numbered,zone,style}=flags();
 for(const r of root.querySelectorAll('[data-choice]'))r.checked=r.value===val(r.dataset.choice);
 for(const [k,on] of Object.entries({text:same||style==='textnr',pattern:custom,digits:numbered,gap:groups&&val('mode')==='islands',point:numbered&&val('origin')==='point',recenter:numbered&&val('origin')==='center'&&(!zone||zlist.some(z=>z.type==='K'||z.type==='*'))}))find(k).parentElement.hidden=!on;
 for(const [k,on] of Object.entries({tags:custom,groups,zones:groups&&zone,individual:numbered&&val('mode')!=='all',numbers:numbered,here:numbered&&val('origin')==='point'}))find(k).hidden=!on;
 root.querySelector('[data-line="origin"]').hidden=!numbered;
 find('policyHint').textContent=modes.find(m=>m[0]===val('policy'))[2];
 const gap=val('gap');
 const all=val('mode')==='all',keep=val('policy')==='keep';
 const usesG=style==='letters'||custom&&val('pattern').includes('{G}')||zone&&zlist.some(z=>z.pattern?.includes('{G}'));
 const enabled=style==='letters'||custom&&val('pattern').includes('{G}');
 if(!val('firstLetter'))find('firstLetter').value='A';
 const start=enabled?val('firstLetter'):'A',sequence=[0,1,2].map(n=>shiftLetter(start,n)).join(', ');
 find('firstLetter').parentElement.hidden=find('letterHelp').hidden=!enabled;
 find('letterHelp').textContent=all?tx('Wszystkie wioski dostaną literę '+start+'.','All villages use the letter '+start+'.'):tx('Skrypt nadaje kolejne litery automatycznie ('+sequence+'…). Po Z następuje AA.','Letters are assigned automatically ('+sequence+'…). AA follows Z.');
 const base=all?(numbered?tx('Wszystkie wioski mają jedną wspólną numerację.','All villages share one numbering sequence.'):''):zone?
 tx('Każda strefa ma własne ustawienia nazw.','Each zone has its own naming settings.'):
 tx('Skrypt łączy wioski oddalone o maks. '+gap+' pól, także przez sąsiednie wioski.','Villages up to '+gap+' fields apart are grouped together, including chains of neighbours.');
 const letter=all?'':zone?
 tx('{G} wstawia literę strefy według kolejności na liście. Puste strefy też mają literę.','{G} inserts the zone letter based on list order. Empty zones keep their letters.'):
 tx('{G} wstawia literę skupiska, niezależnie od grup w grze.','{G} inserts the cluster letter, independent of in-game groups.');
 find('geoHint').textContent=(base+(usesG?' '+letter:'')).trim();
 root.querySelector('[data-choice="origin"][value="center"]').nextSibling.textContent=' '+(all?tx('Od środka wszystkich wiosek','From the centre of all villages'):zone?tx('Od środka każdej strefy','From each zone centre'):tx('Od środka każdego skupiska','From each cluster centre'));
 find('recenter').nextSibling.textContent=' '+(all?tx('Wyznacz ponownie środek wszystkich wiosek','Recalculate the centre of all villages'):zone?tx('Wyznacz ponownie środki kontynentów i „Pozostałych”','Recalculate the centres of continent and remaining zones'):tx('Wyznacz ponownie środki skupisk','Recalculate cluster centres'));
 find('recenter').parentElement.querySelector('small').textContent=tx('Po zdobyciu lub utracie wiosek nowy środek może zmienić kolejność. Zostaw odznaczone, aby użyć zapamiętanego środka.','Gaining or losing villages can shift the centre and change the order. Leave unchecked to use the saved centre.');
 find('orderHint').textContent=keep?tx('Wioski bez numeru dostają wolne numery od najbliższej do najdalszej. Pasujące numery zostają.','Villages without numbers get free numbers from nearest to farthest. Matching numbers stay in place.'):tx('Numery rosną od najbliższej wioski do najdalszej.','Numbers increase from the nearest village to the farthest.');
 if(val('origin')==='point')find('orderHint').textContent=tx('Wpisz współrzędne z mapy. Najbliższa im wioska jest pierwsza, dalsze dostają kolejne numery.','Enter map coordinates. The nearest village comes first, farther ones follow.')+(keep?tx(' Pasujące numery zostają.',' Matching numbers stay in place.'):'');
 drawPoints();

 if(!/^[1-6]$/.test(val('digits')))find('digits').value='3';
 find('example').setAttribute('role','status');
 if(custom){
  const count=+val('digits');
  find('presets').innerHTML=samplePatterns.map((pat,i)=>'<button type="button" data-preset="'+i+'"><span>'+esc(pat)+'</span> → <strong>'+esc(formatName(pat.replaceAll('{G}',start),1,game.village,count))+'</strong></button>').join('');
  const number=root.querySelector('[data-tag="{nr}"]');
  number.disabled=val('pattern').includes('{nr}');
 }
 find('example').style.color='';
 try{validateFormat(getSettings())}catch(e){find('example').style.color='#8f270b';find('example').textContent=e.message;return}
 const pat=style==='letters'?start+' {nr}':patternOf({style,text:val('text'),pattern:val('pattern')}).replaceAll('{G}',start);
 const samples=same?[formatName(val('text'),0,game.village,1)]:[1,2,3].map(n=>formatName(pat,n,game.village,+val('digits')));
 if(samples[0].length>32){find('example').style.color='#8f270b';find('example').textContent=tx('Za długa nazwa. Skróć wzór. ','Name too long. Shorten the pattern. ')+samples[0].length+'/32';return}
 find('example').textContent=tx('Przykład formatu   ·   ','Format example   ·   ')+([...new Set(samples)].join('   ·   ')||tx('Wpisz nazwę','Enter a name'))+'   ('+(samples[0]?.length||0)+'/32)';
}
function drawZones(){
 find('zoneRows').innerHTML=zlist.map((z,i)=>{
  const input=(key,p,size)=>'<label>'+({k:tx('Kontynent','Continent'),pt:tx('Punkt','Point'),r:tx('Promień','Radius'),p1:tx('Róg 1','Corner 1'),p2:tx('Róg 2','Corner 2'),start:tx('Od numeru','Start at'),pattern:tx('Wzór','Pattern')}[key])+' <input data-k="'+key+'" size="'+size+'" placeholder="'+p+'" value="'+esc(z[key]??'')+'"></label>';
  return '<div data-index="'+i+'">'+(i+1)+'. <select data-k="type">'+options([['K',tx('Kontynent','Continent')],['R',tx('Promień','Radius')],['P',tx('Prostokąt','Rectangle')],['*',tx('Pozostałe','Remaining villages')]])+'</select>'+
   ({K:input('k','63',4),R:input('pt','x|y',8)+input('r',tx('pola','fields'),4),P:input('p1','x|y',8)+input('p2','x|y',8),'*':''}[z.type])+
   ' '+input('start','1',5)+input('pattern',tx('np. OFF {nr}','e.g. OFF {nr}'),18)+btn('up','▲')+btn('down','▼')+btn('del',tx('Usuń','Remove'))+'<small>'+({K:tx('Dla kontynentu K53 wpisz 53 bez litery K.','For continent K53, enter 53 without the K.'),R:tx('Np. punkt 382|610 i promień 10 obejmą wioski do 10 pól od tego punktu.','For example, enter 382|610 and a radius of 10 to include villages within 10 fields of that point.'),P:tx('Wpisz dwa przeciwległe rogi obszaru, np. 380|600 i 400|620.','Enter two opposite corners, e.g. 380|600 and 400|620.'),'*':tx('Tu trafią wioski, których nie objęły wcześniejsze strefy.','Includes villages left out of the zones above.')}[z.type])+'</small></div>';
 }).join('');
 find('zoneRows').querySelectorAll('select').forEach((el,i)=>el.value=zlist[i].type);
}
let overrides={islands:{},rules:{}};
function loadPoints(s){
 overrides={islands:{},rules:{}};
 if(s.overrides){
  for(const mode of ['islands','rules'])for(const [k,v] of Object.entries(s.overrides[mode]||{})){
   if(/^[A-Z]+$/.test(k)&&typeof v==='string'&&v.trim())overrides[mode][k]=v.trim();
  }
 }else if(typeof s.points==='string'){
  for(const l of s.points.split('\n')){
   const m=/^([A-Z]+)\s+(.+)$/i.exec(l.trim());
   if(m)overrides[s.mode==='rules'?'rules':'islands'][m[1].toUpperCase()]=m[2].trim();
  }
 }
}
function originTitle(){
 const n=Object.keys(overrides[val('mode')]||{}).length;
 find('originsTitle').textContent=(val('mode')==='rules'?tx('Osobne punkty startowe dla stref','Custom starting points by zone'):tx('Osobne punkty startowe dla skupisk','Custom starting points by cluster'))+(n?' ('+n+')':tx(' · opcjonalnie',' · optional'));
}
function drawPoints(){
 originTitle();
 const out=find('origins');
 if(find('individual').hidden||!find('individual').open)return;
 try{
  const opts=readOptions(true),common=opts.origin==='point';
  const fallback=common&&!/^\d{1,3}\s*\|\s*\d{1,3}$/.test(opts.point);
  if(fallback)opts.origin='center';
  const layout=makePlan(readAll(),opts,readBook());
  const map=overrides[opts.mode]||{};
  const rows=layout.summary.filter(g=>g.numbered);
  const known=new Set(rows.map(g=>g.baseCode));
  for(const c of Object.keys(map))if(!known.has(c))rows.push({code:shiftLetter(c,offset(opts)),baseCode:c,count:0});
  const fmt=v=>String(Math.round(v*10)/10);
  out.innerHTML='<div class="nwpoints"><div class="nwprow nwphead"><b>'+(val('mode')==='rules'?tx('Strefa','Zone'):tx('Skupisko','Cluster'))+'</b><b>'+tx('Wioski','Villages')+'</b><b>'+tx('Domyślnie','Default')+'</b><b>'+tx('Własny punkt','Custom origin')+'</b></div>'+rows.map(g=>{
   const fallbackLabel=!g.count?tx('Nieaktywna','Inactive'):fallback?tx('Uzupełnij punkt wspólny','Enter shared origin'):(common?tx('Wspólny ','Shared '):tx('Środek ≈ ','Centre ≈ '))+fmt(g.anchor.x)+'|'+fmt(g.anchor.y);
   const v=map[g.baseCode]||'';
   return '<div class="nwprow"><b>'+esc(g.code)+'</b><span>'+g.count+'</span><span>'+esc(fallbackLabel)+'</span><div><input aria-label="'+tx('Punkt grupy ','Origin for group ')+esc(g.code)+'" data-origin="'+esc(g.baseCode)+'" placeholder="x|y" value="'+esc(v)+'" size="8" maxlength="11"><button type="button" class="btn" data-clear="'+esc(g.baseCode)+'" '+(v?'':'disabled')+'>'+tx('Wyczyść','Clear')+'</button></div></div>'
  }).join('')+'</div>';
 }catch(e){out.textContent=String(e.message||e)}
}
function getSettings(){
 const s={zlist,overrides};
 for(const k of ['style','firstLetter','text','pattern','digits','mode','policy','gap','origin','point'])s[k]=val(k);
 return s;
}
function configure(){
 invalidate();sync();put('settings',getSettings());
}
function readOptions(layoutOnly=false){
 const s=getSettings();s.digits=+s.digits;s.gap=Number(s.gap.replace(',','.'));s.recenter=find('recenter').checked;
 const f=flags();if(!f.groups||!f.numbered&&!f.zone&&!s.pattern.includes('{G}'))s.mode='all';if(!f.numbered){s.origin='center';s.recenter=false;s.policy='keep';s.digits=3}if(s.origin!=='center')s.recenter=false;s.points={};
 if(!layoutOnly&&f.numbered&&s.mode!=='all')for(const [code,value] of Object.entries(overrides[s.mode]||{})){
  try{point(value)}catch{
   find('config').open=true;find('individual').open=true;drawPoints();
   find('origins').querySelector('[data-origin="'+code+'"]')?.focus();
   throw Error(tx('Grupa ','Group ')+shiftLetter(code,offset(s))+tx(' — wpisz współrzędne, np. 382|610, lub wyczyść pole.',' — enter coordinates such as 382|610, or clear the field.'));
  }
  s.points[code]=value;
 }
 if(s.style!=='same'&&s.mode==='rules'){
  s.rules=zlist.map(z=>{
   const xy=t=>{const p=point(t||'');return p.x+'|'+p.y};
   let a='*';
   if(z.type==='R'){if(!/^\d+([.,]\d+)?$/.test(z.r))throw Error(tx('Sprawdź promień.','Check the radius.'));a=xy(z.pt)+' '+z.r}
   if(z.type==='K'){if(!/^\d{1,2}$/.test(z.k))throw Error(tx('Sprawdź kontynent.','Check the continent.'));a='K'+z.k}
   if(z.type==='P')a=xy(z.p1)+'-'+xy(z.p2);
   if(!/^\d{1,9}$/.test(z.start))throw Error(tx('Sprawdź początek strefy.','Check the starting number.'));
   return a+' => '+z.start+' => '+(z.pattern||'');
  }).join('\n');
 }
 return s;
}


function namesOK(b){
 return b&&b.names&&typeof b.names==='object'&&!Array.isArray(b.names)&&Object.keys(b.names).length&&Object.entries(b.names).every(([k,n])=>/^[1-9]\d*$/.test(k)&&typeof n==='string'&&n.trim()&&!/[\x00-\x1f\x7f]/.test(n)&&n.length<=512);
}
function listCopies(){
 find('backup').innerHTML='';find('restore').disabled=find('export').disabled=true;
 const base=get('original',null);
 const history=get('backups',[]);
 if(!Array.isArray(history)||history.some(b=>!namesOK(b))||base&&!namesOK(base))throw Error(tx('Uszkodzona kopia. Nie zmieniono danych.','Invalid backup. No changes made.'));
 backups=[...(base?[base]:[]),...history];
 find('restore').disabled=find('export').disabled=!backups.length;
 find('backup').innerHTML=options(backups.map((b,i)=>[i,(i===0&&base?tx('Pierwotna • ','Original • '):'')+(b.time?new Date(b.time).toLocaleString(tx('pl-PL','en-GB'))+' • ':'')+Object.keys(b.names).length]));
}
const labelState=new WeakMap();
function label(el){
 const l=$(el).find('.quickedit-label').first(),cached=l.data('text'),attr=l.attr('data-text');
 const node=el.querySelector('.quickedit-label'),prev=node&&labelState.get(node);
 let raw=typeof cached==='string'?cached:attr;
 if(prev&&prev.cached===cached&&typeof attr==='string'){
  if(prev.attr!==attr)raw=attr;
  else raw=prev.raw;
 }
 if(node)labelState.set(node,{cached,attr,raw});
 if(typeof raw!=='string'||!raw.trim())throw Error(tx('Nie można odczytać nazwy.','Cannot read the name.'));
 return raw.trim();
}
function readAll(){
 const list=[],ids=new Set();
 for(const el of document.querySelectorAll('.quickedit-vn')){
  const id=Number(el.getAttribute('data-id')),name=label(el);
  const t=$(el).find('.quickedit-label').first().text();
  const m=/\((\d{1,3})\|(\d{1,3})\)(?:\s*K\d+)?\s*$/.exec(t);
  if(m&&!cache.has(id)&&t.trim()!==name)cache.set(id,{x:+m[1],y:+m[2]});
  if(!id||ids.has(id)||!cache.has(id))throw Error(tx('Niepełny odczyt wierszy. Odśwież przegląd.','Incomplete rows. Reload the overview.'));
  ids.add(id);list.push({id,name,...cache.get(id),maxLen:Number(el.getAttribute('data-length'))||32,el});
 }
 if(!list.length)throw Error(tx('Pusta lista. Wybierz grupę „Wszystkie”.','Empty list. Select the All group.'));
 return list;
}
function status(r){return r.problem||r.error||(r.skipped?tx('Pominięta','Skipped'):r.done?tx('Zmieniona','Renamed'):r.old===r.target?tx('Bez zmian','Unchanged'):tx('Do zmiany','Pending'))}
const pending=r=>!r.done&&!r.sent&&!r.skipped&&!r.problem&&r.old!==r.target;
function render(){
 if(!plan)return;
 const p=plan,filter=val('filter'),term=val('search').toLowerCase();
 const set=p.rows.filter(r=>(!filter||r.code===filter)&&(!term||[r.old,r.target,r.x+'|'+r.y].some(t=>t.toLowerCase().includes(term))));
 const list=set.filter(r=>!find('only').checked||r.problem||r.error||pending(r));
 const errors=p.rows.filter(r=>r.problem||r.error).length,done=p.rows.filter(r=>r.done).length,total=p.rows.filter(r=>r.old!==r.target).length;
 const left=set.filter(pending),skip=p.rows.filter(r=>r.skipped).length;
 next=left[0];
 find('view').hidden=false;
 find('summary').textContent=(p.restore?tx('Przywracanie • ','Restoring • '):'')+tx('W planie ','Planned ')+p.rows.length+tx(' • bez zmian ',' • unchanged ')+(p.rows.length-total)+tx(' • do wykonania ',' • pending ')+p.rows.filter(pending).length+tx(' • błędy ',' • errors ')+errors+tx(' • pominięte ',' • skipped ')+skip;
 const notice=[...p.warnings];
 if(p.rows.some(r=>r.problem))notice.unshift(tx('Popraw błędy przed zmianami.','Fix errors before renaming.'));
 if(p.rows.some(r=>r.problem===tx('Powtórzenie','Duplicate'))&&val('mode')==='rules')notice.push(tx('Zmień numer początkowy strefy albo daj jej własny wzór.','Change the zone start number or give the zone its own pattern.'));
 if(p.outside.length)notice.push(tx('Poza zakresem: ','Out of scope: ')+p.outside.length);
 if(p.same)notice.push(tx('Powtórzenia nazw są dozwolone w tym planie.','Duplicate names are allowed in this plan.'));
 find('warning').textContent=notice.join(' • ');
 const show=list.slice(0,limit);
 if(next){const index=show.indexOf(next);if(index>=0)show.splice(index,1);show.unshift(next)}
 find('rows').innerHTML=show.map(r=>'<tr class="'+(r===next?'sel':'')+'"><td>'+r.x+'|'+r.y+' · '+esc(r.code)+'</td><td>'+esc(r.done?r.target:r.old)+'</td><td>'+esc(r.target)+'</td><td class="'+(r.problem||r.error?'nwwarn':'')+'">'+esc(status(r))+'</td></tr>').join('');
 if(next&&find('rows').closest('.nwlist').scrollTop&&limit===150)find('rows').closest('.nwlist').scrollTop=0;
 find('more').hidden=list.length<=limit;
 find('target').textContent=tx('Zakres: ','Scope: ')+(filter||tx('wszystkie','all'))+(term?' • „'+term+'”':'')+' ('+left.length+') • '+(next?next.x+'|'+next.y+'  '+next.old+' → '+next.target:tx('Brak kolejnych zmian w tym zakresie','No more changes in this scope'));
 find('progress').textContent=!done?'':tx(' Zmieniono ',' Renamed ')+done+tx(' z ',' of ')+total+' ';
 find('bar').hidden=done===0;find('bar').max=total||1;find('bar').value=done;
 find('next').textContent=next?.error?tx('Ponów','Retry'):tx('Zmień następną','Rename next');
 find('next').disabled=find('skip').disabled=busy||!next||p.blocked;
}
const token=()=>Date.now()+'-'+Math.random().toString(36).slice(2);
function preview(backup){
 invalidate();
 const all=readAll(),book=readBook();
 assertFresh(all);
 const total=Number(game.player.villages);
 const partial=!Number.isSafeInteger(total)||total!==all.length;
 const s=backup?null:readOptions();
 let p;
 if(backup){
  if(!namesOK(backup)||backup.scope&&backup.scope!==scope)throw Error(tx('Nieprawidłowa kopia lub inny świat albo konto.','Invalid backup or a different world or account.'));
  if(!backup.scope&&!confirm(tx('Starsza kopia bez identyfikatora konta i świata. Wczytać do podglądu?','Legacy backup without account or world ID. Preview it?')))return;
  const rows=all.filter(v=>Object.hasOwn(backup.names,v.id)).map(v=>{
   const target=backup.names[v.id].trim();
   return {...v,old:v.name,target,code:tx('Kopia','Backup'),problem:target.length>v.maxLen?tx('Za długa','Too long'):''};
  });
  if(!rows.length)throw Error(tx('Brak wspólnych wiosek.','No matching villages.'));
  p={restore:true,rows,summary:[{label:tx('Kopia','Backup'),code:tx('Kopia','Backup'),count:rows.length}],outside:[],warnings:Object.keys(backup.names).length===rows.length?[]:[tx('Brak na liście: ','Missing from list: ')+(Object.keys(backup.names).length-rows.length)],same:true};
 }else {
  p=makePlan(all,s,book);
  if(!p.same&&flags().numbered){
   const count=policy=>{const alt=s.policy===policy?p:makePlan(all,{...s,policy},book);return alt.rows.some(r=>r.problem)?'—':alt.rows.filter(pending).length};
   p.warnings.push(tx('Liczba zmian • ','Changes • ')+modes.map(([key,title])=>{try{return title+': '+count(key)}catch{return title+': —'}}).join(' • '));
  }
 }
 if(partial)p.warnings.unshift(tx('Lista częściowa. Otwórz wszystkie wioski, aby sprawdzić pełną numerację.','Partial list. Open all villages to check numbering.'));
 if(!total)p.warnings.push(tx('Nie potwierdzono liczby wiosek na koncie.','Could not verify the total village count.'));
 if(s?.policy==='reset')p.warnings.unshift(tx('Numeracja od nowa.','Renumbering from scratch.'));
 const owners=new Set(all.map(v=>v.name));
 if(!p.same&&p.rows.some(r=>r.old!==r.target&&owners.has(r.target)))p.warnings.push(tx('W trakcie zmian nazwy mogą się chwilowo powtarzać.','Names may temporarily overlap during renaming.'));
 p.blocked=p.rows.some(r=>r.problem)||partial;
 p.all=all;p.book=book;p.id=token();p.url=location.href;p.options=JSON.stringify(getSettings());p.policy=s?.policy;
 put('active136',p.id);
 if(!backup&&!p.blocked&&!p.rows.some(pending)){
  for(const r of p.rows)if(r.nr!=null)book.reg[r.id]={name:r.target,nr:r.nr,code:r.letter?r.baseCode:undefined};
  book.blocks=p.blocks;book.centers=p.centers;book.old=p.old;book.nums=p.nums;put('book136',book);
 }
 plan=p;limit=150;
 if(!backup){
  const example=p.rows.slice(0,3).map(r=>r.target);
  find('example').textContent=tx('W planie: ','Planned: ')+example.join(' · ');find('config').querySelector('summary').textContent=tx('Ustawienia numeracji','Numbering settings')+' · '+example.join(' · ');
  if(!p.blocked)find('config').open=false;
 }
 find('filter').innerHTML=options([['',tx('Wszystkie','All')],...p.summary.map(g=>[g.code,g.label+' ('+g.count+')'+(g.anchor?' · '+Math.round(g.anchor.x)+'|'+Math.round(g.anchor.y):'')])]);
 find('search').value='';message('');render();
}
function checkPlan(p){
 if(p!==plan||p.url!==location.href||get('active136','')!==p.id||p.options!==JSON.stringify(getSettings())){
  invalidate();throw Error(tx('Plan lub karta uległy zmianie. Kliknij Podgląd.','Plan or tab changed. Click Preview.'));
 }
}
function secure(p){
 const snap={scope,time:Date.now(),names:Object.fromEntries(p.all.map(v=>[v.id,v.name]))};
 const base=get('original',null);let hist=get('backups',[]);
 if(base&&(!namesOK(base)||base.scope&&base.scope!==scope))throw Error(tx('Sprawdź kopię pierwotną.','Check the original backup.'));
 if(!Array.isArray(hist)||hist.some(b=>!namesOK(b)))throw Error(tx('Sprawdź historię kopii.','Check the backup history.'));
 // Pierwotna: najstarsza znana nazwa każdej wioski, także z kopii zapisanych przez 1.3.4 (hist jest od najnowszej)
 const names=Object.assign({},snap.names,...hist.map(b=>b.names),base?.names);
 if(JSON.stringify(names)!==JSON.stringify(base?.names))put('original',{scope,time:base?.time||Date.now(),names});
 // przywracanie nie dodaje kopii, żeby nie usunąć najstarszej, z której może właśnie korzystać
 if(!p.restore&&JSON.stringify(hist[0]?.names)!==JSON.stringify(snap.names))hist=[snap,...hist].slice(0,5);
 put('backups',hist);listCopies();
 if(!p.restore){
  put('settings',getSettings()); // także ustawienia, których gracz nie ruszał: po odświeżeniu mają być te same
  p.book.blocks=p.blocks;p.book.centers=p.centers;p.book.old=p.old;p.book.nums=p.nums;p.book.start=p.start;
  for(const r of p.rows)if(r.old===r.target&&r.nr!=null)p.book.reg[r.id]={name:r.target,nr:r.nr,code:r.letter?r.baseCode:undefined};
  put('book136',p.book);
 }
 p.saved=true;
}
function live(r,editing=false){
 if(!r.el.isConnected||Number(r.el.getAttribute('data-id'))!==r.id)throw Error(tx('Brak wiersza lub zmiana ID. Przelicz plan.','Missing row or changed ID. Preview again.'));
 if(editing&&!r.el.querySelector('.quickedit-label'))return null;
 return label(r.el);
}
async function execute(p,r){
 checkPlan(p);
 assertFresh([r]);
 if(live(r)!==r.old)throw Error(tx('Konflikt nazwy. Przelicz plan.','Name conflict. Preview again.'));
 if(p.saved&&!namesOK(get('original',null)))throw Error(tx('Brak kopii pierwotnej. Przelicz plan.','Original backup missing. Preview again.'));
 if(!p.saved){
  if((p.policy==='reset'||p.restore||p.same)&&!confirm(tx('Plan obejmuje ','Planned changes: ')+p.rows.filter(pending).length+tx(' zmian. Rozpocząć od wskazanej wioski?','. Start with the selected village?')))return;
  for(const v of p.all)if(live(v)!==v.name)throw Error(tx('Lista zmieniła się od podglądu. Przelicz plan.','List changed since preview. Preview again.'));
  secure(p);
 }
 checkPlan(p);
 if(next!==r||live(r)!==r.old)throw Error(tx('Zmiana celu. Przelicz plan.','Target changed. Preview again.'));
 const el=$(r.el);
 if(r.el.querySelector('.quickedit-edit input[type=text]')?.getClientRects().length)throw Error(tx('Zakończ ręczną edycję.','Finish manual editing first.'));
 // Znacznik dla innych kart zapisujemy przed wysłaniem: gdy brakuje miejsca, nazwa się nie zmienia.
 const mark=()=>{const log=get('confirmed138',{})||{};log[r.id]={name:r.target,time:Date.now(),token:p.id};put('confirmed138',log);ownChanges.set(r.id,p.id)};
 mark();
 el.find('.rename-icon').first().trigger('click');
 const input=el.find('.quickedit-edit input[type=text]').first();
 const button=el.find('.quickedit-edit input[type=button], .quickedit-edit .btn').first();
 if(!input.length||!button.length)throw Error(tx('Nie znaleziono edycji nazwy.','Name editor not found.'));
 input.val(r.target);
 checkPlan(p);
 const visible=live(r,true);if((visible!==null&&visible!==r.old)||!r.el.querySelector('.quickedit-edit input[type=text]')||input.val()!==r.target)throw Error(tx('Treść wiersza uległa zmianie.','Row content changed.'));
 r.sent=true; // raz wysłana wioska nie wraca do kolejki bez nowego podglądu
 button.trigger('click');
 for(let i=0;i<100;i++){
  await new Promise(resolve=>setTimeout(resolve,50));
  let now=null;try{now=live(r,true)}catch{}
  if(now===r.target){
   r.done=true;r.error='';mark();
   if(!p.restore&&r.nr!=null){
    p.book.reg[r.id]={name:r.target,nr:r.nr,code:r.letter?r.baseCode:undefined};
    put('book136',p.book);
   }
   checkPlan(p);
   message(tx('Zmieniono ','Renamed ')+r.x+'|'+r.y+tx(' na ',' to ')+r.target);return;
  }
 }
 throw Error(tx('Brak potwierdzenia po 5 s. Skrypt nie wyśle tej nazwy ponownie. Odśwież stronę i kliknij Podgląd.','No confirmation after 5 s. The script will not send it again. Reload the page and click Preview.'));
}
async function step(){
 if(busy||!plan||!next||plan.blocked)return;
 const p=plan,r=next,focusNext=document.activeElement===find('next');
 busy=true;usedPress=presses;root.inert=true;find('next').disabled=true;
 try{
  if(navigator.locks?.request)await navigator.locks.request(prefix+'change',{ifAvailable:true},lock=>{
   if(!lock)throw Error(tx('Trwa zmiana w innej karcie.','Another tab is renaming a village.'));
   return execute(p,r);
  });
  else throw Error(tx('Brak obsługi blokady kart w przeglądarce.','This browser does not support tab locking.'));
 }catch(e){
  if(r.done)invalidate();else r.error=String(e.message||e);
  message(e);
 }finally{busy=false;root.inert=false;render();if(focusNext&&plan===p&&!find('next').disabled)find('next').focus({preventScroll:true})}
}

	function rulesToZones(text) {
		const out = [];
		String(text || '').split('\n').forEach(raw => {
			const parts = raw.split('=>').map(p => p.trim());
			if (parts.length < 2 || !parts[0]) { return; }
			const area = parts[0], z = { start: parts[1], pattern: parts.slice(2).join('=>') };
			const val = v => (v === '?' ? '' : v);
			let m;
			if (area === '*') { z.type = '*'; }
			else if ((m = area.match(/^K?(\d{0,2})$/i))) { z.type = 'K'; z.k = m[1]; }
			else if ((m=area.match(/^(\d+\|\d+)\s+(\d+\|\d+)$/))) {z.type='P';z.p1=m[1];z.p2=m[2];}
            else if ((m = area.match(/^(\S*)\s+(\S*)$/)) && !/-/.test(area)) { z.type = 'R'; z.pt = val(m[1]); z.r = val(m[2]); }
			else if ((m = area.match(/^(\S*)\s*[-–]\s*(\S*)$/))) { z.type = 'P'; z.p1 = val(m[1]); z.p2 = val(m[2]); }
			else { return; }
			out.push(z);
		});
		return out.length ? out : [{ type: '*', start: 1, pattern: '' }];
	}
function init(){
 let saved=null,broken='';
 try{saved=get('settings',null)}catch(e){broken=e}
 settings={...DEFAULTS,...(saved||{})};
 // Po aktualizacji z 1.3.4 bez zapisanych ustawień zostaje jej domyślny format „Wioska 001”
 const from134=!saved&&!localStorage.getItem(prefix+'book136')&&(localStorage.getItem(prefix+'backups')||localStorage.getItem(prefix+'plan'));
 if(from134)settings.style='textnr';
 for(const k of ['style','firstLetter','digits','mode','gap','origin','point','text','pattern'])find(k).value=settings[k];
 find('policy').value=settings.policy||(settings.keep===false?'reset':'keep');
 loadPoints(settings);
 zlist=Array.isArray(settings.zlist)&&settings.zlist.length&&settings.zlist.every(z=>z&&'KRP*'.includes(z.type))?settings.zlist:rulesToZones(settings.rules);
 drawZones();sync();invalidate();if(from134)try{put('settings',getSettings())}catch{} // format z 1.3.4 zostaje na stałe, także po samym Podglądzie
 if(broken)message(broken);try{listCopies()}catch(e){message(e)}
 find('info').textContent=document.querySelectorAll('.quickedit-vn').length+tx(' wiosek • grupa gry ',' villages • game group ')+(String(activeGroup??'')||tx('bieżąca','current'));
}
const resetBtn=document.createElement('button');resetBtn.type='button';resetBtn.className='btn';resetBtn.textContent=tx('Wyczyść ustawienia','Reset settings');
find('copies').appendChild(resetBtn);
resetBtn.onclick=()=>{
 if(busy||!confirm(tx('Usunąć ustawienia i rejestr numeracji? Kopie pozostaną.','Reset settings and numbering history? Backups will be kept.')))return;
 try{invalidate();for(const k of ['book136','settings','active136','confirmed138'])localStorage.removeItem(prefix+k);
  put('settings',{}); // po wyczyszczeniu obowiązują ustawienia domyślne tej wersji, nie format z 1.3.4
  // uszkodzone kopie odkładamy pod inną nazwę, żeby nie blokowały skryptu
  for(const k of ['original','backups']){
   let good=false;try{const v=get(k,null);good=v===null||(k==='original'?namesOK(v):Array.isArray(v)&&v.every(namesOK))}catch{}
   if(!good){const t=localStorage.getItem(prefix+k);localStorage.removeItem(prefix+k);try{localStorage.setItem(prefix+k+'_uszkodzona',t)}catch{}}
  }find('recenter').checked=false;init();find('config').open=true}catch(e){message(e)}
};
try{init()}catch(e){invalidate();message(e);find('copies').open=true}
find('individual').addEventListener('toggle',drawPoints);
function edit(e){
 const t=e.target;
 if(!find('config').contains(t))return;
 try{
  if(t.dataset.origin){
   const code=t.dataset.origin,map=overrides[val('mode')];
   if(t.value.trim())map[code]=t.value.trim();else delete map[code];
   t.nextElementSibling.disabled=!map[code];originTitle();invalidate();put('settings',getSettings());return;
  }
  if(t.dataset.choice==='mode')restoreAll=false;
  if(t.dataset.choice)find(t.dataset.choice).value=t.value;
  if(t.dataset.k){
   zlist[+t.closest('[data-index]').dataset.index][t.dataset.k]=t.value.trim();
   if(t.dataset.k==='type')drawZones();
  }
  configure();
 }catch(err){message(err)}
}
root.addEventListener('input',e=>{if(!e.target.dataset.choice&&e.target.tagName!=='SELECT')edit(e)});
root.addEventListener('change',e=>{if(e.target.tagName==='SELECT'||e.target.dataset.choice)edit(e)});
root.addEventListener('click',e=>{
 const b=e.target.closest('button');if(!b||busy)return;
 e.preventDefault();
 try{
  const k=b.dataset.id;
  if(b.dataset.clear){delete overrides[val('mode')][b.dataset.clear];configure();return}
  if(b.dataset.preset!==undefined){const f=find('pattern');f.value=samplePatterns[Number(b.dataset.preset)];f.focus();f.setSelectionRange(f.value.length,f.value.length);configure();return}
  if(b.dataset.tag){const f=find('pattern');f.setRangeText(b.dataset.tag,f.selectionStart,f.selectionEnd,'end');f.focus();configure();return}
  if(k==='preview')preview();
  if(k==='restore') {if(!backups.length)throw Error(tx('Brak kopii.','No backup.'));preview(backups[+val('backup')])}
  if(k==='export'){if(!backups.length)throw Error(tx('Brak kopii.','No backup.'));find('json').value=JSON.stringify(backups[+val('backup')]);find('json').select()}
  if(k==='import'){invalidate();let data;try{data=JSON.parse(val('json'))}catch{throw Error(tx('Niepoprawny JSON.','Invalid JSON.'))}if(!namesOK(data))throw Error(tx('Niepoprawna kopia.','Invalid backup.'));preview(data)}
  if(k==='next')step();
  if(k==='skip'&&next){next.error='';next.skipped=true;message(tx('Pominięto ','Skipped ')+next.x+'|'+next.y);render()}
  if(k==='more'){limit+=150;render()}
  if(k==='here'){find('point').value=game.village.x+'|'+game.village.y;configure()}
  if(k==='add'){const j=zlist.findIndex(z=>z.type==='*');zlist.splice(j<0?zlist.length:j,0,{type:'R',pt:'',r:'15',start:zlist.length*100+1});drawZones();configure()}
  if(['up','down','del'].includes(k)){
   const i=+b.closest('[data-index]').dataset.index,j=i+(k==='up'?-1:1);
   if(k==='del')zlist.splice(i,1);else if(zlist[j])[zlist[i],zlist[j]]=[zlist[j],zlist[i]];
   drawZones();configure();
  }
 }catch(err){message(err)}
});
for(const k of ['search','only','filter'])find(k).addEventListener(k==='search'?'input':'change',()=>{limit=150;render()});
window.addEventListener('storage',e=>{
 if(plan&&(!e.key||e.key===prefix+'active136'&&e.newValue!==JSON.stringify(plan.id))){
  invalidate();message(tx('Inna karta zmieniła plan. Kliknij Podgląd.','Another tab changed the plan. Click Preview.'));
 }
});
const repeats=new Set();window.addEventListener('keydown',e=>{
 if(e.key==='Enter'||e.key===' '){
  if(e.target===find('next')&&(e.repeat||held))e.preventDefault();
  held=true;
 }
 // cyfra wpisywana w pole tekstowe nie uruchamia skrótu
 if(!e.repeat&&/^\d$/.test(e.key)&&!e.target.closest?.('input:not([type=radio],[type=checkbox],[type=button]),textarea,select'))presses++;
 if(e.repeat){repeats.add(e.code||e.key);window.NW144repeat=true}
},true);
window.addEventListener('keyup',e=>{if(e.key==='Enter'||e.key===' ')held=false;repeats.delete(e.code||e.key);window.NW144repeat=!!repeats.size},true);
window.addEventListener('blur',()=>{repeats.clear();held=false;window.NW144repeat=false});
// Gra potrafi wykonać skrót dwa razy po jednym naciśnięciu, więc każda zmiana wymaga nowego naciśnięcia
// cyfry (tylko do nich można przypisać skrót) albo kliknięcia w pasek skrótów.
window.addEventListener('pointerdown',e=>{if(e.target.closest?.('#quickbar_contents'))presses++},true);
window.NW144=()=>{
 if(usedPress===presses)return;
 usedPress=presses; // naciśnięcie w trakcie zmiany przepada, a nie wykonuje się później
 if(busy)return;
 if(!plan||!next||next.error||plan.blocked)return message(tx('Sprawdź plan i następny cel.','Check the plan and next target.'));
 if(!window.NW144repeat&&!window.event?.repeat&&next&&!next.error&&!document.hidden&&root.isConnected&&!root.querySelector('input:focus,textarea:focus,select:focus')&&find('target').getBoundingClientRect().top>=0&&find('target').getBoundingClientRect().bottom<=innerHeight&&find('target').getBoundingClientRect().height>0)step();else message(tx('Pokaż cel i zakończ edycję pól.','Show the target and finish editing fields.'));
};
})();
