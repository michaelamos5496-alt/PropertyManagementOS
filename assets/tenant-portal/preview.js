/*
 * Clickable mockup of the planned tenant portal ("Coming soon" on the FIE
 * website, js/components/home.js). Everything here is invented sample data
 * kept in this page: it never contacts Supabase or any real company, and
 * refreshing starts it again. A classic script in its own file so the
 * Content Security Policy (script-src 'self') allows it.
 */
(() => {
const $=s=>document.querySelector(s);
const P={home:'M3 11l9-7 9 7v9H3zM9 20v-6h6v6',payments:'M5 3h14v18l-3-2-2 2-2-2-2 2-2-2-3 2zM9 8h6M9 12h6',lease:'M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6',contact:'M4 5h16v11H9l-5 4z',phone:'M5 4h4l2 5-2.500 1.500a11 11 0 005 5L15 13l5 2v4a1 1 0 01-1 1A15 15 0 014 5a1 1 0 011-1',repairs:'M14 6a4 4 0 015-3l-2.500 2.500 2 2L21 5a4 4 0 01-5 5l-8.500 8.500a2 2 0 01-3-3L13 7z',chat:'M4 20l1.300-4A8 8 0 118.500 19.200zM9 10h6M9 13.500h4',mail:'M3 6h18v12H3zM3 7l9 7 9-7',x:'M6 6l12 12M18 6L6 18'};
const ic=n=>`<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="${P[n]}"/></svg>`;
const RENT=3600,CO='Palm Court Homes';
// month, day paid, amount, method, receipt number
const S={claims:[{id:1,who:'Kofi Boateng',unit:'A2',amt:2900,how:'Bank transfer',ref:'TRF 88214',on:'28 Dec',st:'wait'}],jobs:[
{id:1,who:'Ama Mensah',unit:'B4',kind:'Plumbing',text:'Kitchen tap drips all night, even when it is closed tight.',on:'27 Dec',st:2},
{id:2,who:'Efua Owusu',unit:'C1',kind:'Electrical',text:'The socket by the bedroom window has stopped working.',on:'28 Dec',st:0},
{id:3,who:'Ama Mensah',unit:'B4',kind:'Electrical',text:'Light on the second floor landing is out.',on:'9 Nov',st:3}],next:4,pays:[['March',4,3600,'Bank transfer',1041],['April',2,3600,'Mobile money',1068],['May',5,3600,'Mobile money',1097],['June',4,3600,'Mobile money',1123],['July',3,3600,'Bank transfer',1150],['August',5,3600,'Mobile money',1182],['September',4,3600,'Mobile money',1209],['October',2,3600,'Mobile money',1236],['November',4,3600,'Bank transfer',1264],['December',3,2400,'Mobile money',1291]]};
const ME='Ama Mensah',STEPS=['Sent','Seen','Being fixed','Fixed'],shots={};
const esc=s=>String(s).replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';');
const MONTHS=[...new Set(S.pays.map(p=>p[0]))],billed=RENT*MONTHS.length;
const sum=a=>a.reduce((s,p)=>s+p[2],0),inMonth=x=>sum(S.pays.filter(p=>p[0]===x)),paid=()=>sum(S.pays),owed=()=>billed-paid();
const waiting=()=>S.claims.filter(c=>c.who===ME&&c.st==='wait').reduce((s,c)=>s+c.amt,0);
const n=v=>v.toLocaleString('en-GB',{minimumFractionDigits:2}),m=v=>'GHS '+n(v);
const rno=p=>'RCT-2026-'+p[4],day=p=>`${p[1]} ${p[0]} 2026`;
const co=`<div class="co"><b aria-hidden="true">PC</b>${CO}</div>`;
const dl=a=>`<dl>${a.map(([k,v])=>`<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>`;
const item=p=>`<button class="item" data-receipt="${p[4]}"><span class="ic">${ic('payments')}</span><span><strong>${p[0]} rent</strong><small>${p[1]} ${p[0].slice(0,3)}, ${p[3].toLowerCase()}</small></span><span class="num">${m(p[2])}</span></button>`;
const copyRow=(k,v)=>`<div class="row"><span><span class="sub">${k}</span><br><strong style="font-weight:500">${v}</strong></span><button class="copy" data-copy="${v}" aria-label="Copy ${k.toLowerCase()}">Copy</button></div>`;
const later='<span class="tag later">Later</span>';
const claimCards=()=>S.claims.filter(c=>c.who===ME&&c.st!=='ok').map(c=>`<section class="card wait"><span class="tag w">${c.st==='wait'?'Waiting for the office to confirm':'The office could not find this payment'}</span><strong style="font-weight:500">${m(c.amt)} by ${c.how.toLowerCase()}</strong><span class="sub">Sent ${c.on}, reference ${esc(c.ref)}${c.st==='wait'?'':'. Check the reference and send it again, or contact the office.'}</span></section>`).join('');
const steps=j=>`<ol class="steps" aria-label="Progress: ${STEPS[j.st]}">${STEPS.map((s,i)=>`<li class="${i<=j.st?'on':''}">${s}</li>`).join('')}</ol>`;
const shot=j=>shots[j.id]?`<img class="shot" src="${shots[j.id]}" alt="Photo sent with the report">`:'';
const V={
home:()=>{const o=owed(),d=inMonth('December');return `<div class="view"><section class="hero">${co}<h2>${o?'Hello Ama, you owe':'Hello Ama, you are up to date'}</h2><p class="big"><small>GHS</small>${n(o)}</p><p>${o?'Left to pay on December rent, was due 5 December':'Nothing to pay until 5 January'}</p>${o?'<button class="btn" data-pay>How to pay</button>':''}</section>${claimCards()}
<section class="card"><div class="row"><h3>December rent</h3><span class="tag ${o?'w':''}">${o?'Part paid':'Paid'}</span></div><div class="meter"><i style="width:${d/RENT*100}%"></i></div><p class="sub">${m(d)} paid of ${m(RENT)}</p></section>
<section class="card row"><div><h3>Next rent</h3><p class="sub">January, due 5 January 2027</p></div><strong class="num">${m(RENT)}</strong></section>
<section><div class="row"><h3 style="font-size:17px;font-weight:600">Latest payments</h3><button class="link" data-go="payments">See all</button></div><div class="card list">${S.pays.slice(-3).reverse().map(item).join('')}</div></section><button class="link" data-go="office" style="text-align:center">See the office's side</button><p class="sub" style="text-align:center">Coming soon. Mockup with invented sample data. <a href="/" style="color:var(--accent)">Back to FIE</a></p></div>`},
payments:()=>`<div class="view"><h2>Payments</h2>${claimCards()}<section class="card"><p class="sub">Paid since March 2026</p><p class="big" style="font-size:36px">${m(paid())}</p><p class="sub">${owed()?m(owed())+' still to pay':'All rent charged so far is paid'}</p>
<div class="bars" role="img" aria-label="Rent paid by month, March to November in full. December: ${m(inMonth('December'))} of ${m(RENT)}.">${MONTHS.map(x=>`<div><span><i style="height:${inMonth(x)/RENT*100}%"></i></span>${x[0]}</div>`).join('')}</div></section>
<section><h3 style="font-size:17px;font-weight:600">Receipts</h3><p class="sub" style="margin-bottom:10px">Tap a payment to open its receipt.</p><div class="card list">${[...S.pays].reverse().map(item).join('')}</div></section></div>`,
repairs:()=>`<div class="view"><div class="row"><h2 style="font-size:30px">Repairs</h2>${later}</div><button class="btn" data-report>Report a problem</button>${S.jobs.filter(j=>j.who===ME).sort((a,b)=>(a.st===3)-(b.st===3)||b.id-a.id).map(j=>`<section class="card"><div class="row"><h3>${j.kind}</h3><span class="sub">Sent ${j.on}</span></div><p style="margin-top:6px;font-size:15px;overflow-wrap:anywhere">${esc(j.text)}</p>${shot(j)}${steps(j)}</section>`).join('')}</div>`,
office:()=>{const c=S.claims.filter(c=>c.st==='wait'),j=S.jobs.filter(j=>j.st<3);return `<div class="view"><div class="row"><div class="co"><b aria-hidden="true" style="background:#3F5E4A;color:#fff">PC</b>${CO} office</div>${later}</div><h2>From your tenants</h2><div class="cols">
<section><h3 style="font-size:17px;font-weight:600">Payments to confirm (${c.length})</h3>${c.map(c=>`<div class="card"><div class="row"><h3>${c.who}</h3><span class="sub">Apartment ${c.unit}</span></div><p class="big" style="font-size:28px;margin-top:4px">${m(c.amt)}</p><p class="sub" style="overflow-wrap:anywhere">${c.how}, ${esc(c.ref)}, sent ${c.on}</p><div class="acts"><button class="btn" data-ok="${c.id}">Confirm payment</button><button class="btn alt" data-no="${c.id}">Not found</button></div></div>`).join('')||'<p class="card sub">Nothing to confirm. When a tenant says they have paid, it shows here.</p>'}</section>
<section><h3 style="font-size:17px;font-weight:600">Open problems (${j.length})</h3>${j.map(j=>`<div class="card"><div class="row"><h3>${j.kind}</h3><span class="sub">${j.on}</span></div><p class="sub">${j.who}, Apartment ${j.unit}</p><p style="margin-top:6px;font-size:15px;overflow-wrap:anywhere">${esc(j.text)}</p>${shot(j)}${steps(j)}<div class="acts"><button class="btn" data-step="${j.id}">${['Mark as seen','Start repair','Mark as fixed'][j.st]}</button></div></div>`).join('')||'<p class="card sub">No open problems.</p>'}</section></div><button class="link" data-go="home" style="text-align:center">Back to the tenant's phone</button></div>`},
lease:()=>`<div class="view"><h2>Your lease</h2><img class="pic" src="../images/property-apartments.svg" alt="Illustration of an apartment building">
<section class="card"><div class="row"><h3>61 days left</h3><span class="tag">Active</span></div><div class="meter"><i style="width:83%"></i></div><div class="row sub"><span>1 March 2026</span><span>28 February 2027</span></div><p style="margin-top:12px;font-size:15px">Want to stay on? Speak to the office before your lease ends.</p><button class="link" data-go="contact">Contact the office</button></section>
<section class="card">${dl([['Home','Apartment B4'],['Property','Palm Court, East Legon, Accra'],['Type','Two bedrooms, second floor'],['Rent',m(RENT)+' a month'],['Due','5th of each month'],['Deposit held',m(7200)]])}</section></div>`,
contact:()=>`<div class="view"><h2>Contact the office</h2><p style="color:var(--ink2)">If a payment is missing or a figure looks wrong, send us the receipt or transfer reference.</p>
<section class="card"><h3>Message us on WhatsApp</h3><p class="sub" style="margin:4px 0 14px">Your name and apartment are already filled in.</p><button class="btn wa" style="width:100%" data-wa>${ic('chat')}Write a message</button></section>
<section class="card list">${copyRow('Phone and WhatsApp','030 555 0142')}${copyRow('Email','rent@palmcourt.example')}${copyRow('Your reference','B4-MENSAH')}</section>
<section class="card"><h3>Office hours</h3>${dl([['Monday to Friday','8:30am to 5pm'],['Saturday','9am to 1pm'],['Sunday','Closed']])}</section><button class="link" data-go="sign-in" style="text-align:center">Sign out</button></div>`,
'sign-in':()=>`<div class="view signin"><section class="hero">${co}<h2>Welcome, Ama</h2><p>Your home at Palm Court, Apartment B4</p></section><form id="form" novalidate><h3 style="font-size:18px;font-weight:600">Enter your code</h3><p class="sub" style="font-size:15px">We sent a 6-digit code to the phone number ending 42.</p><label class="sub" for="otp">6-digit code</label><input id="otp" inputmode="numeric" maxlength="6" autocomplete="off" aria-describedby="err"><p class="err" id="err" role="alert"></p><button class="btn">Open my account</button><p class="sub">Mockup: any 6 digits will work.</p></form></div>`};
let back=null,timer;
const toast=t=>{$('#toast').textContent=t;clearTimeout(timer);timer=setTimeout(()=>$('#toast').textContent='',2200)};
const freeze=on=>{$('#main').inert=on;$('#tabs').inert=on};
function close(){if(!$('#layer').innerHTML)return;if(location.hash==='#paid'){location.hash='home';return}$('#layer').innerHTML='';freeze(false);back?.focus();back=null}
function sheet(title,body){if(!$('#layer').innerHTML)back=document.activeElement;$('#layer').innerHTML=`<div class="scrim"><section class="sheet" role="dialog" aria-modal="true" aria-labelledby="st"><div class="row"><h2 id="st">${title}</h2><button class="x" data-close aria-label="Close">${ic('x')}</button></div>${body}</section></div>`;freeze(true);$('.x').focus({preventScroll:true})}
function receipt(p){const left=RENT-sum(S.pays.filter(q=>q[0]===p[0]&&q[4]<=p[4]));sheet('Receipt',`<div class="paper"><strong>${CO}</strong><p class="big">${m(p[2])}</p>${dl([['Receipt',rno(p)],['Date',day(p)],['Received from','Ama Mensah'],['For',p[0]+' rent, Apartment B4'],['Paid by',p[3]],['Left on this month',m(left)]]).replaceAll('<dt','<dt style="color:#646B68"')}</div><button class="btn" data-copy="${CO}. Receipt ${rno(p)}: ${m(p[2])} received from Ama Mensah on ${day(p)} for ${p[0]} rent, Apartment B4. Left on this month: ${m(left)}.">Copy receipt details</button>`)}
function pay(){sheet('How to pay',`<p style="color:var(--ink2)">Pay <strong>${m(owed())}</strong> either way below. Use your reference so the office can match it to you.</p><div class="card list">${copyRow('Your reference','B4-MENSAH')}${copyRow('Mobile money, '+CO,'055 555 0142')}${copyRow('Bank account, Sample Bank','0000 1234 5678')}</div><div class="row"><p class="sub">Already sent the money?</p>${later}</div><button class="btn" data-claim>I've paid</button>`)}
function claim(){const left=owed()-waiting();if(left<=0)return sheet("I've paid",`<p>${owed()?'The office is already checking your payment. You will see it here once they confirm it.':'You have nothing left to pay right now.'}</p><button class="btn" data-close>Close</button>`);
sheet("I've paid",`<form class="f" id="claimForm" novalidate><p style="color:var(--ink2)">Tell the office what you sent. Your balance changes once they confirm it.</p><label for="amt">Amount in GHS<input id="amt" inputmode="decimal" value="${left}"></label><label for="how">How you paid<select id="how"><option>Mobile money</option><option>Bank transfer</option></select></label><label for="ref">Transfer reference<input id="ref" maxlength="40" autocomplete="off"></label><p class="err" id="ferr" role="alert"></p><button class="btn">Send to the office</button></form>`)}
const TOPICS={'A payment':'I have a question about a payment.','My lease':'I would like to talk about my lease.','A repair':'I would like an update on a repair.','Something else':''};
const opener=t=>`Hello, this is Ama Mensah from Apartment B4, Palm Court. ${TOPICS[t]}`.trim();
function wa(){sheet('WhatsApp the office',`<form class="f" id="waForm" novalidate><label for="topic">What is it about?<select id="topic">${Object.keys(TOPICS).map(t=>`<option>${t}</option>`).join('')}</select></label><label for="msg">Your message<textarea id="msg" maxlength="500" style="min-height:120px">${opener('A payment')}</textarea></label><p class="err" id="ferr" role="alert"></p><button class="btn wa">${ic('chat')}Open WhatsApp</button></form>`)}
document.addEventListener('change',e=>{if(e.target.id!=='topic')return;const b=$('#msg');if(Object.keys(TOPICS).some(t=>opener(t)===b.value.trim())||!b.value.trim())b.value=opener(e.target.value)});
function report(){sheet('Report a problem',`<form class="f" id="jobForm" novalidate><label for="kind">What is it about?<select id="kind"><option>Plumbing</option><option>Electrical</option><option>Doors and locks</option><option>Appliance</option><option>Something else</option></select></label><label for="text">What is wrong?<textarea id="text" maxlength="300"></textarea></label><label for="photo">Photo, if it helps<input id="photo" type="file" accept="image/*"></label><p class="err" id="ferr" role="alert"></p><button class="btn">Send to the office</button></form>`)}
function redraw(msg){const t=$('#main').scrollTop;show();$('#main').scrollTop=t;$('#main').focus({preventScroll:true});toast(msg)}
function show(){const h=location.hash.slice(1),id=Object.hasOwn(V,h)?h:'home';$('.phone').classList.toggle('office',id==='office');back=null;$('#layer').innerHTML='';freeze(false);
$('#main').innerHTML=V[id]();$('#main').scrollTop=0;$('#tabs').hidden=id==='sign-in'||id==='office';
$('#tabs').innerHTML=['home','payments','repairs','lease','contact'].map(t=>`<a href="#${t}">${ic(t)}${t[0].toUpperCase()+t.slice(1)}</a>`).join('');
document.querySelectorAll('nav a').forEach(a=>a.hash==='#'+(h==='paid'&&a.closest('.stage')?h:id)?a.setAttribute('aria-current','page'):a.removeAttribute('aria-current'));if(h==='paid')claim()}
document.addEventListener('click',async e=>{const b=e.target.closest('button');
if(e.target.classList.contains('scrim')||b?.hasAttribute('data-close'))return close();
if(!b)return;const d=b.dataset;
if(d.go)location.hash=d.go;else if(d.receipt)receipt(S.pays.find(p=>p[4]==d.receipt));else if('pay' in d)pay();else if('claim' in d)claim();else if('report' in d)report();else if('wa' in d)wa();
else if(d.ok){const c=S.claims.find(c=>c.id==d.ok);c.st='ok';if(c.who===ME)S.pays.push(['December',29,c.amt,c.how,1300+c.id]);redraw(c.who===ME?`Confirmed. Ama now owes ${m(owed())}`:'Payment confirmed')}
else if(d.no){S.claims.find(c=>c.id==d.no).st='no';redraw('The tenant will be asked to check it')}
else if(d.step){const j=S.jobs.find(j=>j.id==d.step);j.st++;redraw('Tenant now sees: '+STEPS[j.st])}
else if(d.copy){try{await navigator.clipboard.writeText(d.copy);toast('Copied')}catch{toast('Could not copy here')}}});
document.addEventListener('submit',e=>{e.preventDefault();const f=e.target.id,bad=(t,s)=>{$('#ferr').textContent=t;$(s).focus()};
if(f==='claimForm'){const a=Number($('#amt').value.replace(/,/g,'')),left=owed()-waiting(),ref=$('#ref').value.trim();
if(!(a>0))return bad('Enter the amount you sent.','#amt');if(a>left)return bad(`That is more than the ${m(left)} left to pay.`,'#amt');if(!ref)return bad('Enter the reference from your transfer.','#ref');
S.claims.push({id:S.next++,who:ME,unit:'B4',amt:Math.round(a*100)/100,how:$('#how').value,ref,on:'29 Dec',st:'wait'});if(location.hash==='#paid')location.hash='home';redraw('Sent to the office');$('#main').scrollTop=0;return}
if(f==='waForm'){const t=$('#msg').value.trim();if(!t)return bad('Write a message first.','#msg');
return sheet('Ready in WhatsApp',`<p style="color:var(--ink2)">WhatsApp opens on your phone with this message to ${CO}. You press Send.</p><p class="bubble">${esc(t)}</p><p class="sub">This is a mockup, so WhatsApp does not open and nothing is sent.</p><button class="btn" data-close>Done</button>`)}
if(f==='jobForm'){const text=$('#text').value.trim();if(!text)return bad('Say what is wrong so the office can help.','#text');const id=S.next++,p=$('#photo').files[0];if(p?.type.startsWith('image/'))shots[id]=URL.createObjectURL(p);
S.jobs.push({id,who:ME,unit:'B4',kind:$('#kind').value,text,on:'29 Dec',st:0});redraw('Sent to the office');$('#main').scrollTop=0;return}
if(/^\d{6}$/.test($('#otp').value))location.hash='home';else{$('#err').textContent='Enter all 6 digits.';$('#otp').focus()}});
document.addEventListener('keydown',e=>{if(e.key==='Escape')close()});
addEventListener('hashchange',show);
show();
})();
