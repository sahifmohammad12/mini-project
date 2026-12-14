"use strict";
const $ = id => document.getElementById(id);
let token = "", offset = 0, total = 0, selected = null, busy = false;
function el(tag, text, className) {
  const item = document.createElement(tag);
  if (text !== undefined) item.textContent = text;
  if (className) item.className = className;
  return item;
}
function notice(text, error = false) {
  $("notice").textContent = text;
  $("notice").className = error ? "error" : "";
  $("notice").hidden = !text;
}
function signedOut() {
  token = ""; offset = 0; selected = null;
  $("dashboard").hidden = true; $("login").hidden = false;
  $("publishers").replaceChildren(); $("detail").replaceChildren(); $("detail").hidden = true;
  $("key").value = "";
}
async function api(path, method = "GET", body) {
  const res = await fetch("/api/operator" + path, {
    method, cache: "no-store", headers: {
      ...(token ? { Authorization: "Bearer " + token } : {}),
      ...(method !== "GET" ? { "Content-Type": "application/json" } : {}),
    }, ...(method !== "GET" ? { body: JSON.stringify(body || {}) } : {}),
  });
  const data = await res.json();
  if (!res.ok) {
    if (res.status === 401 && token) signedOut();
    throw new Error(data.error || "Request failed");
  }
  return data;
}
function button(label, fn, className = "secondary") {
  const b = el("button", label, className);
  b.type = "button";
  b.addEventListener("click", () => run(fn));
  return b;
}
async function run(fn) {
  if (busy) return;
  busy = true;
  try { notice(""); await fn(); } catch (err) { notice(err.message, true); }
  finally { busy = false; }
}
function status(c) {
  return c.approved ? (c.active_key ? ["Approved","approved"] : ["No active key","inactive"]) :
    (c.review === "reject" ? ["Rejected","rejected"] : ["Pending review",""]);
}
async function load() {
  const data = await api("/publishers?offset=" + offset);
  total = data.total;
  $("count").textContent = "(" + total + ")";
  $("page-label").textContent = total ? (offset+1) + "–" + Math.min(offset+data.pageSize,total) + " of " + total : "0 publishers";
  $("prev").disabled = offset === 0; $("next").disabled = offset+data.pageSize >= total;
  const list = $("publishers"); list.replaceChildren();
  if (!data.companies.length) list.append(el("p","No publishers have registered yet.","empty"));
  for (const c of data.companies) {
    const row = el("article",undefined,"publisher"), identity = el("div");
    identity.append(el("strong",c.name),el("div",c.company_id + " · " + c.created_at,"meta"));
    const [label, css] = status(c); identity.append(el("span",label,"status "+css));
    const actions = el("div",undefined,"actions");
    actions.append(button("Details",()=>showDetail(c.company_id)));
    if (!c.approved) {
      actions.append(button("Approve",()=>mutate(c.company_id,"approve","Confirm the publisher identity before approving "+c.company_id+"?"),"primary"));
      if(c.review !== "reject") actions.append(button("Reject",()=>mutate(c.company_id,"reject","Reject the request from "+c.company_id+"?"),"danger"));
    } else {
      actions.append(button("Rotate key",()=>mutate(c.company_id,"rotate","Issue a new signing key for "+c.company_id+"?")));
    }
    row.append(identity,actions); list.append(row);
  }
}
async function showDetail(id) {
  const data = await api("/publishers/"+encodeURIComponent(id)); selected = id;
  const detail = $("detail"); detail.replaceChildren(); detail.hidden = false;
  const close = button("Close",()=>{selected=null;detail.hidden=true;},"secondary close-detail");
  detail.append(close, el("h2", data.company.name),el("p",data.company.company_id),el("h3","Signing keys"));
  if(!data.keys.length) detail.append(el("p","No signing keys."));
  for(const k of data.keys) {
    const row=el("div",undefined,"key-row");
    row.append(el("strong", k.revoked_at ? "Revoked" : k.retired_at ? "Retired" : "Active"),el("div",k.key_id,"meta"),el("div","Issued "+k.created_at,"meta"));
    if(!k.revoked_at) row.append(button("Revoke key",()=>mutate(id,"revoke","Revoke this key? Existing registrations signed by it will fail authenticity checks.",{keyId:k.key_id}),"danger"));
    detail.append(row);
  }
  detail.append(el("h3","Audit history"));
  if(!data.audit.length) detail.append(el("p","No operator actions recorded."));
  for(const event of data.audit) {
    const row=el("div",undefined,"audit-row");row.append(el("strong",event.event),el("div",event.created_at,"meta")); detail.append(row);
  }
}
async function mutate(id, action, prompt, body) {
  if(!window.confirm(prompt)) return;
  await api("/publishers/"+encodeURIComponent(id)+"/"+action,"POST",body);
  await load();
  if(selected===id) await showDetail(id);
  notice("Publisher action completed: "+action+".");
}
$("login-form").addEventListener("submit",e=>{
  e.preventDefault(); run(async()=>{
    const key=$("key").value; $("key").value="";
    const data=await api("/login","POST",{key}); token=data.token;
    try { await load(); $("login").hidden=true; $("dashboard").hidden=false; }
    catch(err) { signedOut(); throw err; }
  });
});
$("refresh").addEventListener("click",()=>run(async()=>{await load();if(selected)await showDetail(selected);}));
$("logout").addEventListener("click",()=>run(async()=>{try{await api("/logout","POST");}finally{signedOut();}}));
$("prev").addEventListener("click",()=>run(async()=>{offset=Math.max(0,offset-25);await load();}));
$("next").addEventListener("click",()=>run(async()=>{offset+=25;await load();}));
