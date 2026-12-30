(() => {
  let active;
  const make=(tag,text,cls)=>{
    const el=document.createElement(tag);
    if(text) el.textContent=text;
    if(cls) el.className=cls;
    return el;
  };
  window.closePdcTools=()=>{
    const dialog=active;
    active=null;
    if(dialog) { dialog.close(); dialog.remove(); }
  };
  window.askPdc=(snapshot)=>{
    if (!snapshot?.access?.ai) return;
    window.closePdcTools();
    const dialog=active=make("dialog");
    dialog.id="askPdcDialog";
    dialog.setAttribute("aria-labelledby","askPdcTitle");
    dialog.innerHTML='<form><header><h2 id="askPdcTitle">Ask PDC AI</h2>'+
      '<button class="ghost-button" type="button">Close</button></header>'+
      '<p>Ask in English, Gujarati or Hindi. Questions stay on this server.</p>'+
      '<label>Client<select id="askClient"><option value="">All clients I can see</option></select></label>'+
      '<label>Your question<input autofocus type="text" id="askText" autocomplete="off" required maxlength="350"></label>'+
      '<div class="ask-actions"><small></small><button class="primary-button" type="submit">Ask PDC</button></div>'+
      '<div class="ask-examples"></div><details><summary>More questions</summary><div class="ask-examples"></div></details>'+
      '<section id="askResult" aria-live="polite" tabindex="-1"></section></form>';
    const form=dialog.querySelector("form"), select=form.querySelector("select"), input=form.querySelector("input");
    const result=form.querySelector("section"), submit=form.querySelector('[type="submit"]');
    for(const c of [...snapshot.clients].sort((a,b)=>a.name.localeCompare(b.name)))
      select.add(new Option(c.name+(c.phone?" · "+c.phone.slice(-4):""),c.id));
    form.querySelector(".ask-actions small").textContent="Report date · "+snapshot.date+" · IST";
    form.querySelector("header button").onclick=window.closePdcTools;
    dialog.onclose=()=>{ if(active===dialog) active=null; dialog.remove(); };
    const groups = form.querySelectorAll(".ask-examples");
    const prompts = ["Who should I call today?", "No food photos today", "Feedback pending",
      "Weekly weight pending", "Team performance", "Inactive for 7 days", "Progress last 30 days", "Weekly feedback pending"];
    const required={"Who should I call today?":"pending","Team performance":"team","Progress last 30 days":"progress"};
    for(const [index,q] of prompts.filter(q=>!required[q] || snapshot.access[required[q]]).entries()) {
      if (index===0) input.placeholder=q;
      const chip=make("button",q);
      chip.type="button";
      chip.onclick=()=>{
        if(submit.disabled) return;
        input.value=q;
        if(q.startsWith("Progress")&&!select.value) {
          result.textContent="Select a client above and press Ask PDC.";
          select.focus();
        } else form.requestSubmit();
      };
      groups[index < 3 ? 0 : 1].append(chip);
    }
    form.onsubmit=async event=>{
      event.preventDefault();
      if(submit.disabled) return;
      submit.disabled=true;
      result.textContent="Checking authorized records…";
      try {
        const response=await api("/api/monitor/ask",{method:"POST",body:JSON.stringify({
          question:input.value.trim(),date:snapshot.date,clientId:select.value,
        })});
        if(active!==dialog) return;
        result.replaceChildren(make("h3",response.title));
        if(response.note) result.append(make("p",response.note));
        if(!response.items.length && /team|ranking/.test(response.intent)) result.append(make("p","No matching team records."));
        for(const row of response.items) {
          const el=make("div",null,"ask-row");
          const linked=row.clientId && snapshot.clients.some(c=>c.id===row.clientId);
          const name=make(linked?"button":"strong",row.name);
          if(linked) {
            name.type="button";
            name.onclick=()=>{
              window.closePdcTools();
              const weekly=snapshot.access.weekly && ["satisfaction","weightProgress","form","weight"].includes(response.intent);
              window.openCheckin(row.clientId,weekly?"weekly":"profile",snapshot.date,snapshot);
            };
          }
          el.append(name,make("span",row.detail));
          result.append(el);
        }
        result.focus({preventScroll:true});
        if(result.getBoundingClientRect().top>innerHeight-100) result.scrollIntoView({block:"start"});
      } catch(error) { result.textContent=error.message; }
      finally { submit.disabled=false; }
    };
    document.body.append(dialog);
    dialog.showModal();
  };

  window.exportMonitor=async(snapshot,period,format)=>{
    if (!snapshot?.access?.reports) return;
    const r=await fetch("/api/monitor/export",{method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({date:snapshot.date,period,format,clientIds:snapshot.clients.map(c=>c.id)})});
    if(!r.ok) {
      if (r.status===401) { currentUser=null; applyAuthState(); }
      throw Error((await r.json()).error||"Could not export this report.");
    }
    const a=make("a");
    a.href=URL.createObjectURL(await r.blob());
    a.download="PDC-"+period+"-"+snapshot.date+"."+format;
    document.body.append(a);
    a.click();a.remove();
    setTimeout(()=>URL.revokeObjectURL(a.href),60000);
  };
})();
