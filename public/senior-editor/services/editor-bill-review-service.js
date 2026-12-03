/**
 * editor-bill-review-service.js — My Earnings page (senior editor's own pay).
 * Live-first: reads /api/senior-editor/earnings/* and /api/finance/payment-methods.
 * Every request falls back to the demo ledger so the page still works offline.
 */
(function () {
'use strict';

var API_BASE = '/api/senior-editor';
var FIN_BASE = '/api/finance';

var LIVE = false;
var SUMMARY = null;
var txns=[];
// What the backend numbers ARE (from the summary). Editor earnings are booked
// in naira, but the summary states its own unit — so we never assume and never
// apply the USD FX rate to a naira figure.
var DATA_CURRENCY = 'NGN';
var currentPage=1,PER_PAGE=6,openRowId=null;
var _bound=false;

/* ── Helpers ── */
function esc(v){return String(v==null?'':v).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');}
function round2(n){return Math.round((Number(n)||0)*100)/100;}
/* The summary states its own unit in `currency`. Naira figures go through
   ngnToMoney() (no USD multiplication); only genuine USD data goes through
   usdToMoney(). Treating a naira amount as USD multiplied it by the FX rate and
   showed ₦11.25 as ₦14,625. The withdrawal INPUT stays in the backend unit. */
function money(n){
  var v=Math.abs(Number(n)||0);
  var usd=DATA_CURRENCY==='USD';
  if(window.DroboardCurrency){
    if(usd && DroboardCurrency.usdToMoney) return DroboardCurrency.usdToMoney(v);
    if(!usd && DroboardCurrency.ngnToMoney) return DroboardCurrency.ngnToMoney(v);
  }
  return (usd?'$':'₦') + v.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
}
function moneySigned(n){ var v=Number(n)||0; return (v<0?'-':'+') + money(v); }
function authHeaders(extra){
  var h=Object.assign({'Accept':'application/json'},extra||{});
  var t=null;try{t=localStorage.getItem('dro_access_token')||sessionStorage.getItem('dro_access_token');}catch(e){}
  if(t)h['Authorization']='Bearer '+t;
  return h;
}
async function api(base,path,options){
  var opts=Object.assign({},options||{});
  opts.credentials='include';
  opts.headers=authHeaders(opts.headers);
  var res=await fetch(base+path,opts);
  var body=await res.json().catch(function(){return{};});
  if(!res.ok){var e=new Error(body.error||('HTTP '+res.status));e.status=res.status;throw e;}
  return body;
}

/* ── Data ── */
async function loadAllRows(){
  var out=[],page=1,total=Infinity;
  while(out.length<total&&page<=8){
    var d=await api(API_BASE,'/editor-bill-review?limit=50&page='+page);
    var items=(d&&d.items)||[];
    out=out.concat(items);
    total=Number(d&&d.total)||out.length;
    if(!items.length)break;
    page++;
  }
  return out;
}

function mapMethod(m){
  var detail;
  if(m.type==='paypal')detail=m.email||'';
  else if(m.type==='mobile')detail=m.phoneNumber||m.provider||'';
  else detail=(m.bankName?m.bankName+' · ':'')+'\u2022\u2022\u2022\u2022';
  return {
    id:String(m.id),
    type:m.type,
    name:m.accountName||('Bank account'),
    detail:detail||'—',
    active:!!m.isDefault,
    raw:m,
  };
}

function applySummary(s){
  if(s&&s.currency) DATA_CURRENCY=String(s.currency).toUpperCase();
  document.getElementById('balanceAmount').textContent=money(s.available);
  document.getElementById('statEarned').textContent=money(s.earned);
  document.getElementById('statWithdrawn').textContent=money(s.withdrawn!=null?s.withdrawn:Math.max(0,s.earned-s.available-s.pendingPayout));
  document.getElementById('statPending').textContent=money(s.pendingPayout);
  document.getElementById('statMonth').textContent=money(s.thisMonth);
  document.getElementById('withdrawBal').textContent=money(s.available);
  document.getElementById('withdrawMin').textContent=s.minWithdrawal?('Minimum withdrawal '+money(s.minWithdrawal)):'';
}

function setLedgerLabel(text){var el=document.getElementById('txnSub');if(el)el.textContent=text;}

async function tryLive(){
  try{
    var res=await Promise.all([
      api(API_BASE,'/earnings/summary'),
      loadAllRows(),
      api(FIN_BASE,'/payment-methods').catch(function(){return null;}),
    ]);
    var s=res[0],rows=res[1],methods=res[2];
    if(!s||typeof s.available!=='number')throw new Error('bad summary');
    LIVE=true;SUMMARY=s;txns=rows;
    paymentMethods=Array.isArray(methods)?methods.map(mapMethod):[];
    if(paymentMethods.length&&!paymentMethods.some(function(m){return m.active;}))paymentMethods[0].active=true;
    applySummary(s);
    if(rows.length&&rows[0].type==='earning'){
      document.getElementById('balanceSub').textContent='Last earning '+rows[0].date+' — '+rows[0].title;
    }else{
      document.getElementById('balanceSub').textContent='No earnings recorded yet';
    }
    renderPM();render();
    setLedgerLabel('Live ledger · '+(rows.length?rows.length+' records':'no transactions yet'));
  }catch(e){
    console.error('[MyEarnings] backend failed:',e);
    setLedgerLabel('Backend not connected');
    var box=document.getElementById('tableBody');
    if(box) box.innerHTML='<div style="padding:40px 16px;text-align:center;color:var(--red)"><i class="fas fa-triangle-exclamation" style="font-size:24px;display:block;margin-bottom:8px"></i><div style="font-weight:700">Could not load earnings</div><div style="font-size:11.5px;color:var(--text-faint);margin-top:6px">'+ (e && e.message ? e.message : 'The server is not reachable.') +'</div><button class="mini-btn primary" onclick="location.reload()" style="margin-top:10px"><i class="fas fa-rotate"></i> Refresh Page</button></div>';
    document.getElementById('balanceAmount').textContent='—';
    document.getElementById('statEarned').textContent='—';
    document.getElementById('statWithdrawn').textContent='—';
    document.getElementById('statPending').textContent='—';
    document.getElementById('statMonth').textContent='—';
  }
}

async function refreshLive(){
  if(!LIVE)return;
  try{
    SUMMARY=await api(API_BASE,'/earnings/summary');
    txns=await loadAllRows();
    applySummary(SUMMARY);render();
  }catch(e){toast('Could not refresh — '+e.message);}
}

/* ── Ledger table ── */
function filtered(){
  var q=(document.getElementById('searchInput').value||'').trim().toLowerCase();
  var ty=(document.getElementById('typeFilter').value);
  var st=(document.getElementById('statusFilter').value);
  return txns.filter(function(a){
    if(ty&&a.type!==ty)return false;
    if(st&&a.status!==st)return false;
    if(q&&String(a.title||'').toLowerCase().indexOf(q)===-1&&String(a.id||'').toLowerCase().indexOf(q)===-1)return false;
    return true;
  });
}
function statusPill(s){
  var icons={completed:'fa-check-circle',pending:'fa-clock',processing:'fa-spinner',failed:'fa-times-circle'};
  var cls=icons[s]?s:'pending';
  var label=cls==='failed'?'Failed':cls.charAt(0).toUpperCase()+cls.slice(1);
  return '<span class="status-pill '+cls+'"><i class="fas '+icons[cls]+'"></i>'+label+'</span>';
}
function render(){
  var list=filtered(),total=list.length,tp=Math.max(1,Math.ceil(total/PER_PAGE));
  if(currentPage>tp)currentPage=tp;
  var start=(currentPage-1)*PER_PAGE,page=list.slice(start,start+PER_PAGE);
  var body=document.getElementById('tableBody');
  if(!page.length){
    body.innerHTML='<div class="empty-msg"><i class="fas fa-receipt"></i>No transactions match your filters.</div>';
    document.getElementById('pageBtns').innerHTML='';
    document.getElementById('pageInfo').innerHTML='';
    return;
  }
  body.innerHTML=page.map(function(a){
    var isOpen=openRowId===a.id;
    var isEarning=a.type==='earning';
    var thumb=isEarning
      ? (a.cover
        ? '<div class="tx-thumb"><img src="'+esc(a.cover)+'" alt=""/></div>'
        : '<div class="tx-thumb earning"><i class="fas fa-arrow-down"></i></div>')
      : '<div class="tx-thumb withdrawal"><i class="fas fa-arrow-up"></i></div>';
    var amtCls=isEarning?'positive':'negative';
    var amtHtml = typeof a.num === 'number' ? moneySigned(a.num) : esc(a.amount);
    return '<div><div class="item-row'+(isOpen?' is-open':'')+'" data-id="'+esc(a.id)+'">'+thumb+'<div class="tx-info"><span class="tx-title">'+esc(a.title)+'</span><span class="tx-sub">'+esc(a.id)+'</span></div><div class="tx-date col-date">'+esc(a.date)+'</div><div class="amount '+amtCls+'">'+amtHtml+'</div><div class="col-status">'+statusPill(a.status)+'</div></div><div class="item-detail'+(isOpen?' show':'')+'" id="detail-'+esc(a.id)+'"></div></div>';
  }).join('');
  if(openRowId&&page.some(function(a){return a.id===openRowId;}))renderDetail(openRowId);
  document.getElementById('pageInfo').innerHTML='Showing <b>'+(start+1)+'</b> – <b>'+Math.min(start+PER_PAGE,total)+'</b> of <b>'+total+'</b> transactions';
  renderPag(tp);
}
function renderDetail(id){
  var a=txns.find(function(x){return x.id===id;});if(!a)return;
  var p=document.getElementById('detail-'+id);if(!p)return;
  var isEarning=a.type==='earning';
  var amtDetail = typeof a.num === 'number' ? moneySigned(a.num) : esc(a.amount);
  p.innerHTML='<div class="detail-inner"><div class="detail-grid"><div class="detail-card"><label>Transaction ID</label><b>'+esc(a.id)+'</b></div><div class="detail-card"><label>Type</label><b>'+(isEarning?'Earning':'Withdrawal')+'</b></div><div class="detail-card accent"><label>Amount</label><b>'+amtDetail+'</b></div><div class="detail-card"><label>Date</label><b>'+esc(a.date)+'</b></div></div><div style="background:var(--card);border:1px solid var(--border);border-radius:12px;padding:14px 16px;margin-bottom:16px"><div style="font-size:10px;font-weight:700;color:var(--text-faint);text-transform:uppercase;letter-spacing:.05em;margin-bottom:6px;display:flex;align-items:center;gap:5px"><i class="fas fa-note-sticky" style="color:var(--accent)"></i> Description</div><p style="font-size:12.5px;color:var(--text-muted);line-height:1.7">'+esc(a.desc)+'</p></div></div>';
}
function renderPag(tp){
  var w=document.getElementById('pageBtns');if(tp<=1){w.innerHTML='';return;}
  var h='<button class="pg-btn"'+(currentPage<=1?' disabled':'')+' onclick="go('+(currentPage-1)+')"><i class="fas fa-chevron-left"></i></button>';
  for(var i=1;i<=tp;i++)h+='<button class="pg-btn'+(i===currentPage?' active':'')+'" onclick="go('+i+')">'+i+'</button>';
  h+='<button class="pg-btn"'+(currentPage>=tp?' disabled':'')+' onclick="go('+(currentPage+1)+')"><i class="fas fa-chevron-right"></i></button>';
  w.innerHTML=h;
}
function go(p){currentPage=p;render();}
function toast(m){var t=document.getElementById('toast');if(!t)return;t.textContent=m;t.classList.add('show');clearTimeout(t._t);t._t=setTimeout(function(){t.classList.remove('show');},2400);}

/* ── Payment Methods ── */
var paymentMethods=[];
function findPM(id){return paymentMethods.find(function(m){return String(m.id)===String(id);});}
function renderPM(){
  var grid=document.getElementById('pmGrid');
  var html=paymentMethods.map(function(m){
    var icon=m.type==='bank'?'fa-building-columns':m.type==='paypal'?'fab fa-paypal':'fa-mobile-screen';
    return '<div class="pm-card'+(m.active?' active':'')+'" data-id="'+esc(m.id)+'"><div class="pm-check"><i class="fas fa-check"></i></div><div class="pm-icon"><i class="fas '+icon+'"></i></div><div class="pm-name">'+esc(m.name)+'</div><div class="pm-detail">'+esc(m.detail)+'</div><div class="pm-actions"><button class="pm-btn" title="Edit" onclick="event.stopPropagation();editPM(\''+esc(m.id)+'\')"><i class="fas fa-pen"></i></button><button class="pm-btn del" title="Delete" onclick="event.stopPropagation();deletePM(\''+esc(m.id)+'\')"><i class="fas fa-trash"></i></button></div></div>';
  }).join('');
  html+='<div class="pm-card pm-add" onclick="openAddPM()"><i class="fas fa-plus"></i><span>Add New Method</span></div>';
  grid.innerHTML=html;
  grid.querySelectorAll('.pm-card:not(.pm-add)').forEach(function(card){
    card.addEventListener('click',function(){selectPM(card.dataset.id);});
  });
  updateWithdrawMethods();
}
async function selectPM(id){
  var m=findPM(id);if(!m)return;
  if(!LIVE){
    paymentMethods.forEach(function(x){x.active=String(x.id)===String(id);});
    renderPM();toast('Payment method selected');
    return;
  }
  try{
    await api(FIN_BASE,'/payment-methods/'+encodeURIComponent(id)+'/default',{method:'PUT',headers:{'Content-Type':'application/json'},body:'{}'});
    paymentMethods.forEach(function(x){x.active=String(x.id)===String(id);});
    renderPM();toast('Default payment method updated');
  }catch(e){toast('Could not update default — '+e.message);}
}
function updateWithdrawMethods(){
  var sel=document.getElementById('withdrawMethod');
  var keep=sel.value;
  sel.innerHTML=paymentMethods.map(function(m){return'<option value="'+esc(m.id)+'">'+esc(m.name)+' · '+esc(m.detail)+'</option>'}).join('');
  if(keep&&paymentMethods.some(function(m){return String(m.id)===String(keep);}))sel.value=keep;
  else{
    var active=paymentMethods.find(function(m){return m.active;});
    if(active)sel.value=String(active.id);
  }
}
function syncPMFields(){
  var t=document.getElementById('pmType').value;
  var l2=document.getElementById('pmLabel2'),i2=document.getElementById('pmName2');
  if(t==='bank'){l2.textContent='Account Number';i2.placeholder='e.g. 0123456789';}
  else if(t==='paypal'){l2.textContent='PayPal Email';i2.placeholder='e.g. wren@email.com';}
  else{l2.textContent='Mobile Number';i2.placeholder='e.g. +234 801 234 5678';}
}
function methodBody(type,name,detail){
  var body={type:type,accountName:name};
  if(type==='bank'&&detail)body.accountNumber=detail;
  if(type==='paypal'&&detail)body.email=detail;
  if(type==='mobile'&&detail)body.phoneNumber=detail;
  return body;
}
async function reloadMethods(){
  if(!LIVE)return;
  try{
    var list=await api(FIN_BASE,'/payment-methods');
    paymentMethods=(list||[]).map(mapMethod);
    if(paymentMethods.length&&!paymentMethods.some(function(m){return m.active;}))paymentMethods[0].active=true;
    renderPM();
  }catch(e){toast('Could not load payment methods');}
}

function attachShell(){
  if(!window.SeniorEditorSidebar||!window.SeniorEditorSidebar.attach)return;
  var userSession=window.AuthSession&&window.AuthSession.getSync?window.AuthSession.getSync():{};
  var userName=userSession.name||userSession.handle||'Editor';
  SeniorEditorSidebar.attach('#dashRoot',{activeItem:'editor-bill-review',title:'My Earnings',subtitle:'Track your earnings, withdrawals, and payment methods',user:null,notifCount:2,searchPlaceholder:'Search…'});
}

function bindWindowActions(){
  window.go=go;
  window.openAddPM=function(){
    document.getElementById('pmModalTitle').textContent='Add Payment Method';
    document.getElementById('pmModalSub').textContent='Add a new withdrawal account';
    document.getElementById('pmEditId').value='';
    document.getElementById('pmType').value='bank';
    document.getElementById('pmName1').value='';
    document.getElementById('pmName2').value='';
    syncPMFields();
    document.getElementById('pmModal').classList.add('show');
  };
  window.editPM=async function(id){
    var m=findPM(id);if(!m)return;
    document.getElementById('pmModalTitle').textContent='Edit Payment Method';
    document.getElementById('pmModalSub').textContent='Update your withdrawal account';
    document.getElementById('pmEditId').value=String(m.id);
    document.getElementById('pmType').value=m.type;
    document.getElementById('pmName1').value=m.name;
    document.getElementById('pmName2').value=(LIVE&&m.type==='bank')?'':(m.detail==='—'?'':m.detail);
    syncPMFields();
    document.getElementById('pmModal').classList.add('show');
    if(!LIVE)return;
    // The list endpoint hides account numbers; this owner-only read reveals it
    // so the form shows what is actually stored.
    try{
      var full=await api(FIN_BASE,'/payment-methods/'+encodeURIComponent(id));
      var val=m.type==='bank'?full.accountNumber:(m.type==='paypal'?full.email:full.phoneNumber);
      if(val)document.getElementById('pmName2').value=val;
    }catch(e){/* leave the field blank if the reveal read fails */}
  };
  window.closePMModal=function(){document.getElementById('pmModal').classList.remove('show');};
  window.savePM=async function(){
    var name=document.getElementById('pmName1').value.trim();
    var detail=document.getElementById('pmName2').value.trim();
    var type=document.getElementById('pmType').value;
    var editId=document.getElementById('pmEditId').value;
    if(!name){toast('Enter an account name');return;}
    if(!editId&&!detail){toast('Fill in all fields');return;}
    if(LIVE){
      try{
        if(editId){
          await api(FIN_BASE,'/payment-methods/'+encodeURIComponent(editId),{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(methodBody(type,name,detail))});
          toast('Payment method updated');
        }else{
          await api(FIN_BASE,'/payment-methods',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(methodBody(type,name,detail))});
          toast('Payment method added');
        }
        closePMModal();
        await reloadMethods();
      }catch(e){toast(e.message||'Could not save payment method');}
      return;
    }
    if(editId){
      var m=findPM(editId);
      if(m){m.name=name;m.type=type;if(detail)m.detail=detail;}
      toast('Payment method updated');
    }else{
      paymentMethods.push({id:String(Date.now()),type:type,name:name,detail:detail,active:false});
      toast('Payment method added');
    }
    closePMModal();renderPM();
  };
  window.deletePM=function(id){
    var m=findPM(id);if(!m)return;
    document.getElementById('deletePmId').value=String(id);
    document.getElementById('deleteModalSub').textContent='Delete '+m.name+' ('+m.detail+')?';
    document.getElementById('deleteModal').classList.add('show');
  };
  window.closeDeleteModal=function(){document.getElementById('deleteModal').classList.remove('show');};
  window.confirmDeletePM=async function(){
    var id=document.getElementById('deletePmId').value;
    if(LIVE){
      try{
        await api(FIN_BASE,'/payment-methods/'+encodeURIComponent(id),{method:'DELETE'});
        closeDeleteModal();
        await reloadMethods();
        toast('Payment method deleted');
      }catch(e){toast(e.message||'Could not delete payment method');}
      return;
    }
    paymentMethods=paymentMethods.filter(function(m){return String(m.id)!==String(id);});
    if(paymentMethods.length&&!paymentMethods.some(function(m){return m.active;}))paymentMethods[0].active=true;
    closeDeleteModal();renderPM();toast('Payment method deleted');
  };
  window.openWithdraw=function(){
    if(!LIVE){toast('Loading earnings data... Please wait');return;}
    if(!paymentMethods.length){toast('Add a payment method first');openAddPM();return;}
    var s=SUMMARY;
    document.getElementById('withdrawModal').classList.add('show');
    applySummary(s);
    document.getElementById('withdrawAmount').value='';
    document.getElementById('withdrawAmount').focus();
  };
  window.closeWithdraw=function(){document.getElementById('withdrawModal').classList.remove('show');};
  window.submitWithdraw=async function(){
    var raw=document.getElementById('withdrawAmount').value;
    var amt=parseFloat(raw);
    var s=SUMMARY;
    if(!LIVE){toast('Backend not connected');return;}
    if(!amt||amt<=0){toast('Enter a valid amount');return;}
    if(s.minWithdrawal&&amt<s.minWithdrawal){toast('Minimum withdrawal is '+money(s.minWithdrawal));return;}
    if(amt>s.available){toast('Amount exceeds your available balance');return;}
    var methodId=document.getElementById('withdrawMethod').value;
    if(!methodId){toast('Choose a payment method');return;}
    var errs={below_minimum:'Amount is below the minimum withdrawal',no_method:'That payment method no longer exists',insufficient:'Amount exceeds your available balance'};
    try{
      await api(API_BASE,'/earnings/withdrawals',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({amount:amt,methodId:String(methodId)})});
      toast('Withdrawal request submitted');
      closeWithdraw();
      await refreshLive();
    }catch(e){toast(errs[e.message]||e.message||'Withdrawal failed');}
  };
}

function bindEvents(){
  if(_bound)return;_bound=true;
  document.addEventListener('click',function(e){
    var row=e.target.closest('.item-row');
    if(row&&!e.target.closest('.actions-cell')){var id=row.dataset.id;openRowId=openRowId===id?null:id;render();}
  });
  document.getElementById('searchInput').addEventListener('input',function(){currentPage=1;render();});
  document.getElementById('typeFilter').addEventListener('change',function(){currentPage=1;render();});
  document.getElementById('statusFilter').addEventListener('change',function(){currentPage=1;render();});
  document.getElementById('pmType').addEventListener('change',syncPMFields);
}

function init(){
  attachShell();
  bindWindowActions();
  bindEvents();
  // The live FX rate arrives asynchronously (currency-service init). Re-render
  // when it lands so figures never stick on the conservative 1300 fallback.
  if(window.DroboardCurrency && DroboardCurrency.onChange){
    DroboardCurrency.onChange(function(){ if(LIVE&&SUMMARY){ applySummary(SUMMARY); render(); } });
  }
  // Do NOT display demo data - wait for live data to load
  // Show loading state
  document.getElementById('balanceAmount').textContent='...';
  document.getElementById('statEarned').textContent='...';
  document.getElementById('statWithdrawn').textContent='...';
  document.getElementById('statPending').textContent='...';
  document.getElementById('statMonth').textContent='...';
  document.getElementById('tableBody').innerHTML='<div style="padding:40px 16px;text-align:center;color:var(--text-faint)"><i class="fas fa-spinner fa-spin" style="font-size:24px;display:block;margin-bottom:8px"></i><div>Loading earnings data...</div></div>';
  setLedgerLabel('Loading...');
  // Load live data - don't fall back to demo
  tryLive();
}

window.EditorBillReviewService={init:init};

})();
