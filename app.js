// ==== Utilities ====
function mlToProb(ml){ if(!isFinite(ml)||ml===0) throw new Error('ML cannot be 0'); return ml<0?(-ml)/(-ml+100):100/(ml+100); }
function probToMl(p){ p=Math.min(Math.max(p,1e-6),1-1e-6); return p>=0.5?Math.round(-100*p/(1-p)):Math.round(100*(1-p)/p); }
function clamp(x,lo,hi){ return Math.max(lo, Math.min(hi, x)); }
function currency(n){ return new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(n); }
function ts(dt=Date.now()){ return new Date(dt).toLocaleString(); }
function toWinFromStake(stake,ml){ return ml<0? (stake*100)/(-ml) : (stake*ml)/100; }
function safeMl(ml){ if(!isFinite(ml)) ml=100; if(ml>2000) ml=2000; if(ml<-2000) ml=-2000; if(ml>-100&&ml<100) ml=(ml>=0?100:-100); return Math.trunc(ml); }
function uid(){ return Math.random().toString(36).slice(2,9); }
const $ = id => document.getElementById(id);

// ==== Auto Adjust (bounded) ====
function autoAdjustTwoWay(mlFav0, mlDog0, targetHold, exposureFav, exposureDog, handle, opts={}){
  const k    = opts.sensitivity ?? 0.10;
  const dMax = opts.deltaMax   ?? 0.03;
  const pMin = opts.pMin       ?? 0.02;
  const pMax = opts.pMax       ?? 0.98;
  const mlMin = opts.mlMin     ?? -2000;
  const mlMax = opts.mlMax     ??  2000;

  let pf = mlToProb(mlFav0), pd = mlToProb(mlDog0);
  const s = pf+pd; let tf=pf/s, td=pd/s;

  const liabGap = (exposureDog??0)-(exposureFav??0);
  const denom = Math.max(1, handle??0);
  let d = k*(liabGap/denom);
  d = clamp(d, -dMax, dMax);

  tf = clamp(tf + d, pMin, pMax); td = 1-tf; td = clamp(td, pMin, pMax); tf = 1-td;

  const scale=1+(targetHold??0);
  pf=tf*scale; pd=td*scale;

  let mlFav=probToMl(pf), mlDog=probToMl(pd);
  mlFav = clamp(mlFav, mlMin, -100);
  mlDog = clamp(mlDog, 100, mlMax);
  return { mlFav, mlDog, note:`Δprob=${(d*100).toFixed(1)}pp (dog-fav liab gap=${liabGap.toFixed(2)})` };
}

// ==== Persistence ====
const STORE_KEY = 'bb_pro_multimarket_v3';
function saveStore(data){ localStorage.setItem(STORE_KEY, JSON.stringify(data)); }
function loadStore(){ try{ return JSON.parse(localStorage.getItem(STORE_KEY)) || null; }catch{ return null; } }

// ==== Core State ====
const defaults = () => ({
  id: uid(),
  title: 'Bears vs Vikings',
  openFavML: -264,
  openDogML: 180,
  currFavML: -264,
  currDogML: 180,
  fixedOverround: 0.045,
  targetHold: 0.05,
  open: true,
  limits: { maxStake:1000, maxPerBettor:5000, overLimit:'Cap', maxHandle:20000 },
  tickets: [],
  graded: false,
  gradeResult: null,
  lastNote: 'Board initialized.',
  audit: [],
  lastReportHtml: ''
});

const app = {
  markets: [],
  activeId: null
};

function logAudit(m, msg){
  m.audit.push(`[${ts()}] ${msg}`);
  while(m.audit.length>500) m.audit.shift();
  renderAudit(m);
  persist();
}

// ==== Market Management ====
function addMarket(copyOf=null){
  const m = copyOf ? JSON.parse(JSON.stringify(copyOf)) : defaults();
  m.id = uid();
  if(!copyOf) logAudit(m, 'Created market.');
  app.markets.push(m);
  app.activeId = m.id;
  renderMarketSelect();
  renderAll();
  persist();
}
function deleteMarket(id){
  const idx = app.markets.findIndex(x=>x.id===id);
  if(idx>=0){
    app.markets.splice(idx,1);
    app.activeId = app.markets[0]?.id || null;
    renderMarketSelect(); renderAll(); persist();
  }
}
function getActive(){ return app.markets.find(m=>m.id===app.activeId) || null; }

function persist(){ saveStore({ markets: app.markets, activeId: app.activeId }); }
function restore(){
  const data = loadStore();
  if(data && Array.isArray(data.markets) && data.markets.length){
    app.markets = data.markets;
    app.activeId = data.activeId || data.markets[0].id;
  } else {
    addMarket(); // creates first default
  }
}

// ==== Rendering ====
function renderMarketSelect(){
  const sel = $('marketSelect');
  sel.innerHTML='';
  app.markets.forEach(m=>{
    const opt=document.createElement('option');
    opt.value = m.id; opt.textContent = m.title;
    if(m.id===app.activeId) opt.selected = true;
    sel.appendChild(opt);
  });
}

function renderAudit(m){
  $('auditLog').textContent = (m.audit && m.audit.length) ? m.audit.slice(-100).join('\n') : '—';
}

function renderBoard(m){
  $('marketTitleHdr').textContent = m.title;
  $('marketTitle').value = m.title;
  $('fixedOverround').value = (m.fixedOverround*100).toFixed(1);
  $('targetHold').value = (m.targetHold*100).toFixed(1);
  $('openFavML').value = m.openFavML;
  $('openDogML').value = m.openDogML;
  $('marketOpen').checked = m.open;

  $('currFavML').textContent = m.currFavML;
  $('currDogML').textContent = m.currDogML;
  $('adjNote').textContent   = m.lastNote || '—';

  $('maxStake').value = m.limits.maxStake;
  $('maxPerBettor').value = m.limits.maxPerBettor;
  $('overLimit').value = m.limits.overLimit;
  $('maxHandle').value = m.limits.maxHandle;

  const snap = snapshotAtOpening(m);
  $('snapHandle').textContent = currency(snap.handle);
  $('snapFav').textContent = currency(snap.pnlFav);
  $('snapDog').textContent = currency(snap.pnlDog);

  if(m.lastReportHtml){
    $('printArea').innerHTML = m.lastReportHtml;
  } else {
    $('printArea').innerHTML = '';
  }
}

function renderLedger(m){
  const tb = $('ledger').querySelector('tbody'); tb.innerHTML='';
  m.tickets.forEach((t,i)=>{
    const tr=document.createElement('tr');
    tr.innerHTML = `<td>#${i+1}</td><td>${new Date(t.time).toLocaleString()}</td>
      <td>${t.bettor||''}</td><td>${t.side}</td><td>${currency(t.stake)}</td><td>${t.ml}</td>
      <td>${t.paid?'Yes':'No'}</td><td>${t.notes||''}</td>`;
    tb.appendChild(tr);
  });
}

function renderAll(){
  const m = getActive();
  if(!m){ $('marketTitleHdr').textContent='—'; return; }
  renderBoard(m); renderLedger(m); renderAudit(m);
}

// ==== Calculations ====
function tallyLiability(m){
  let handle=0, expFav=0, expDog=0;
  for(const t of m.tickets){ handle+=t.stake; const tw=toWinFromStake(t.stake,t.ml); if(t.side==='Favorite') expFav+=tw; else expDog+=tw; }
  return { handle, expFav, expDog };
}
function snapshotAtOpening(m){
  const {handle}=tallyLiability(m);
  const payFav = m.tickets.filter(t=>t.side==='Favorite').reduce((s,t)=>s+toWinFromStake(t.stake,t.ml),0);
  const payDog = m.tickets.filter(t=>t.side==='Underdog').reduce((s,t)=>s+toWinFromStake(t.stake,t.ml),0);
  return { handle, pnlFav: handle - payFav, pnlDog: handle - payDog };
}
function maybeAutoAdjust(m){
  const {handle,expFav,expDog}=tallyLiability(m);
  const {mlFav,mlDog,note}=autoAdjustTwoWay(m.openFavML,m.openDogML,m.targetHold,expFav,expDog,handle,
    {sensitivity:0.10,deltaMax:0.03,pMin:0.02,pMax:0.98,mlMin:-2000,mlMax:2000});
  m.currFavML=safeMl(mlFav); m.currDogML=safeMl(mlDog); m.lastNote=note;
  logAudit(m, `Auto-adjust → Fav ${m.currFavML}, Dog ${m.currDogML}. ${note}`);
  renderBoard(m); persist();
}

// ==== Report Building ====
function buildWinnerReportHTML(m, winnerSide, basis, paid, bookNet){
  const winners = m.tickets.filter(t => t.side === winnerSide);
  const rows = winners.map((t,i)=>{
    const ml = (basis==='Current Board') ? (t.side==='Favorite' ? m.currFavML : m.currDogML) : t.ml;
    const payout = toWinFromStake(t.stake, ml);
    return `<tr>
      <td>${i+1}</td>
      <td>${t.bettor || ''}</td>
      <td>${t.side}</td>
      <td>${t.ml}</td>
      <td>${currency(t.stake)}</td>
      <td>${currency(payout)}</td>
      <td>${new Date(t.time).toLocaleString()}</td>
      <td>${t.notes || ''}</td>
    </tr>`;
  }).join('');

  const { handle } = tallyLiability(m);
  const when = new Date().toLocaleString();

  return `
  <div class="report">
    <h1>Winner Payout Report</h1>
    <h2>${m.title}</h2>
    <p><strong>Generated:</strong> ${when}</p>
    <p><strong>Winner:</strong> ${winnerSide} &nbsp; • &nbsp; <strong>Price Basis:</strong> ${basis}</p>
    <p><strong>Handle:</strong> ${currency(handle)} &nbsp; • &nbsp; <strong>Total To Pay:</strong> ${currency(paid)} &nbsp; • &nbsp; <strong>Book Net:</strong> ${currency(bookNet)}</p>
    <table>
      <thead>
        <tr>
          <th>#</th><th>Bettor</th><th>Side</th><th>Ticket ML</th><th>Stake</th><th>To Pay</th><th>Placed</th><th>Notes</th>
        </tr>
      </thead>
      <tbody>
        ${rows || '<tr><td colspan="8">No winning tickets.</td></tr>'}
      </tbody>
    </table>
  </div>`;
}

// ==== Event Wiring ====
function wire(){
  $('marketSelect').addEventListener('change', e=>{ app.activeId=e.target.value; renderAll(); persist(); });

  $('addMarket').addEventListener('click', ()=>{
    const base = defaults();
    const m = getActive();
    if(m) { base.openFavML=m.openFavML; base.openDogML=m.openDogML; base.fixedOverround=m.fixedOverround; base.targetHold=m.targetHold; }
    base.title = 'New Market ' + (app.markets.length+1);
    addMarket(base);
  });

  $('dupMarket').addEventListener('click', ()=>{
    const m = getActive(); if(!m) return;
    const copy = JSON.parse(JSON.stringify(m));
    copy.title = m.title + ' (copy)';
    copy.tickets = []; copy.graded=false; copy.gradeResult=null; copy.audit=[]; copy.lastReportHtml='';
    addMarket(copy);
  });

  $('delMarket').addEventListener('click', ()=>{
    const m = getActive(); if(!m) return;
    if(!confirm(`Delete market "${m.title}"?`)) return;
    deleteMarket(m.id);
  });

  $('resetMarket').addEventListener('click', ()=>{
    const m = getActive(); if(!m) return;
    m.currFavML=m.openFavML; m.currDogML=m.openDogML; m.tickets=[]; m.graded=false; m.gradeResult=null; m.lastReportHtml='';
    m.lastNote='Board reset to opening prices.'; logAudit(m,'Market reset.'); renderAll(); persist();
  });

  $('saveMarket').addEventListener('click', ()=>{
    const m=getActive(); if(!m) return;
    m.open = $('marketOpen').checked;
    m.title = $('marketTitle').value || m.title;
    m.fixedOverround = (Number($('fixedOverround').value)||0)/100;
    m.targetHold = (Number($('targetHold').value)||0)/100;
    m.openFavML = safeMl(Number($('openFavML').value));
    m.openDogML = safeMl(Number($('openDogML').value));
    m.limits.maxStake = Number($('maxStake').value)||1000;
    m.limits.maxPerBettor = Number($('maxPerBettor').value)||5000;
    m.limits.overLimit = $('overLimit').value;
    m.limits.maxHandle = Number($('maxHandle').value)||20000;
    logAudit(m,'Saved market settings.');
    renderMarketSelect(); renderAll(); persist();

    // Download active market JSON
    const fname = (m.title.replace(/[^a-z0-9]+/gi,'_') || 'market') + '_save_' + new Date().toISOString().replace(/[:.]/g,'-') + '.json';
    const blob = new Blob([JSON.stringify(m, null, 2)], {type:'application/json'});
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href=url; a.download=fname; a.click();
    URL.revokeObjectURL(url);
  });

  $('applySetup').addEventListener('click', ()=>{
    const m=getActive(); if(!m) return;
    m.title = $('marketTitle').value || m.title;
    m.fixedOverround = (Number($('fixedOverround').value)||0)/100;
    m.targetHold = (Number($('targetHold').value)||0)/100;
    m.openFavML = safeMl(Number($('openFavML').value));
    m.openDogML = safeMl(Number($('openDogML').value));
    m.currFavML = m.openFavML; m.currDogML = m.openDogML;
    m.tickets=[]; m.graded=false; m.gradeResult=null; m.lastReportHtml='';
    m.lastNote='Board reset to opening prices.';
    logAudit(m,'Applied setup & reset board.');
    renderAll(); persist();
  });

  $('marketOpen').addEventListener('change', ()=>{ const m=getActive(); if(!m) return; m.open=$('marketOpen').checked; persist(); });

  $('addBet').addEventListener('click', ()=>{
    const m=getActive(); if(!m) return;
    if(m.graded){ alert('Market graded. Reset to post bets.'); return; }
    if(!m.open){ alert('Market is closed.'); return; }
    const bettor=$('bettor').value.trim(); const side=$('side').value; const stake=Number($('stake').value); const notes=$('notes').value.trim();
    if(!bettor){ alert('Enter bettor name'); return; }
    if(!(stake>0)){ alert('Stake must be > 0'); return; }

    const maxStake = Number($('maxStake').value)||m.limits.maxStake;
    const maxPerBettor = Number($('maxPerBettor').value)||m.limits.maxPerBettor;
    const maxHandle = Number($('maxHandle').value)||m.limits.maxHandle;
    const overLimitMode = $('overLimit').value||m.limits.overLimit;

    let adjStake = stake;
    if(stake > maxStake){ if(overLimitMode==='Cap') adjStake = maxStake; else { alert('Stake exceeds Max Stake per Bet'); return; } }
    const existing = m.tickets.filter(t=>t.bettor===bettor).reduce((s,t)=>s+t.stake,0);
    if(existing + adjStake > maxPerBettor){ if(overLimitMode==='Cap') adjStake = Math.max(0, maxPerBettor-existing); else { alert('Bettor exceeds Max Total'); return; } }
    const handleNow = tallyLiability(m).handle + adjStake;
    if(handleNow > maxHandle){ if(overLimitMode==='Cap') adjStake = Math.max(0, maxHandle - tallyLiability(m).handle); else { alert('Market handle limit reached'); return; } }
    if(!(adjStake>0)){ alert('Adjusted stake is 0 by limits.'); return; }

    const ml = (side==='Favorite')? m.currFavML : m.currDogML;
    if(Math.abs(ml)>2000){ alert('Board ML out of bounds'); return; }

    m.tickets.push({ bettor, side, stake: adjStake, ml, time: Date.now(), notes, paid:false });
    $('addedNote').textContent = 'Added.';
    logAudit(m, `Bet added: ${bettor} ${side} ${currency(adjStake)} @ ${ml}`);
    renderLedger(m);
    maybeAutoAdjust(m);
    persist();
  });

  $('deleteBet').addEventListener('click', ()=>{
    const m=getActive(); if(!m) return;
    if(!m.tickets.length){ alert('No bets to delete.'); return; }
    const idStr = prompt('Enter Bet ID to delete (as shown in the ledger):');
    if(idStr===null) return;
    const id = Number(idStr);
    if(!Number.isInteger(id) || id < 1 || id > m.tickets.length){
      alert('Invalid Bet ID.'); return;
    }
    const idx = id - 1;
    const removed = m.tickets.splice(idx,1)[0];
    logAudit(m, `Bet deleted: #${id} ${removed.bettor} ${removed.side} ${currency(removed.stake)} @ ${removed.ml}`);
    renderLedger(m);
    maybeAutoAdjust(m);
    persist();
  });

  $('clearBets').addEventListener('click', ()=>{
    const m=getActive(); if(!m) return;
    if(!confirm('Clear all bets for this market?')) return;
    m.tickets=[]; m.graded=false; m.gradeResult=null; m.lastNote='All bets cleared.'; m.lastReportHtml='';
    logAudit(m,'Cleared all bets.'); renderAll(); persist();
  });

  $('exportCSV').addEventListener('click', ()=>{
    const m=getActive(); if(!m) return;
    const head=['ID','Time','Bettor','Side','Stake','Ticket ML','Paid','Notes'];
    const rows=m.tickets.map((t,i)=>[i+1,new Date(t.time).toISOString(),t.bettor,t.side,t.stake,t.ml,t.paid?'Yes':'No',(t.notes||'').replace(/,/g,';')]);
    const csv=[head,...rows].map(r=>r.join(',')).join('\n');
    const blob=new Blob([csv],{type:'text/csv'}); const url=URL.createObjectURL(blob);
    const a=document.createElement('a'); a.href=url; a.download=(m.title.replace(/[^a-z0-9]+/gi,'_')||'market')+'_ledger.csv'; a.click(); URL.revokeObjectURL(url);
  });

  $('grade').addEventListener('click', ()=>{
    const m=getActive(); if(!m) return;
    if(m.graded){ alert('Already graded.'); return; }
    const winner=$('winner').value; const basis=$('priceBasis').value;
    let paid=0, winners=0, losers=0;
    for(const t of m.tickets){
      const win = (t.side===winner);
      if(win){
        let ml = t.ml;
        if(basis==='Current Board') ml = (winner==='Favorite')? m.currFavML : m.currDogML;
        paid += toWinFromStake(t.stake, ml); winners++;
      } else { losers++; }
    }
    const handle=tallyLiability(m).handle;
    const bookNet = handle - paid;
    const summary = `Winner: ${winner}\nHandle: ${currency(handle)}\nWinners: ${winners} · Losers: ${losers}\nPaid to winners (profit only): ${currency(paid)}\nBook Net: ${currency(bookNet)}`;
    m.graded=true; m.gradeResult={ winner, basis, paid, bookNet, summary };
    logAudit(m, `Graded: ${winner}. Book Net ${currency(bookNet)}.`);
    $('settleSummary').textContent=summary;

    const html = buildWinnerReportHTML(m, winner, basis, paid, bookNet);
    m.lastReportHtml = html;
    $('printArea').innerHTML = html;
    persist();
  });

  $('ungrade').addEventListener('click', ()=>{
    const m=getActive(); if(!m) return;
    m.graded=false; m.gradeResult=null; m.lastReportHtml='';
    logAudit(m, 'Ungraded market (re-opened settlement).');
    $('settleSummary').textContent='—'; $('printArea').innerHTML=''; persist();
  });

  $('printReport').addEventListener('click', ()=>{
    const m=getActive(); if(!m) return;
    if(!m.graded || !m.gradeResult){ alert('Grade the market first to generate the report.'); return; }
    if(!m.lastReportHtml){ m.lastReportHtml = buildWinnerReportHTML(m, m.gradeResult.winner, m.gradeResult.basis, m.gradeResult.paid, m.gradeResult.bookNet); $('printArea').innerHTML=m.lastReportHtml; }
    window.print();
  });

  $('exportAudit').addEventListener('click', ()=>{
    const m=getActive(); if(!m) return;
    const blob=new Blob([m.audit.join('\n')],{type:'text/plain'}); const url=URL.createObjectURL(blob);
    const a=document.createElement('a'); a.href=url; a.download=(m.title.replace(/[^a-z0-9]+/gi,'_')||'market')+'_audit.txt'; a.click(); URL.revokeObjectURL(url);
  });
  $('clearAudit').addEventListener('click', ()=>{
    const m=getActive(); if(!m) return;
    if(!confirm('Clear audit log for this market?')) return;
    m.audit=[]; renderAudit(m); persist();
  });
}

// ==== Boot ====
restore();
window.addEventListener('DOMContentLoaded', ()=>{ renderMarketSelect(); renderAll(); wire(); });
