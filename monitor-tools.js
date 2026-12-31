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
  function normalizeAskTranscript(transcript) {
    // TinyASR sometimes transliterates these report terms or returns English homophones.
    return transcript
      .replace(/(?<![\p{L}\p{M}\p{N}])(?:ફીડબ[ાેૅ][ગક]|ફિડબેક|ફૂડબેક)(?![\p{L}\p{M}\p{N}])/gu, "feedback")
      .replace(/\bfeedback\s+પેન્ડિંગ(?![\p{L}\p{M}\p{N}])/giu, "feedback pending")
      .replace(/^આ\s+જે\s+કોનો\s+(?=feedback pending\b)/iu, "આજે કોનું ")
      .replace(/(?<![\p{L}\p{M}\p{N}])(?:ફૂડ|ફૂટ|food|foot)\s+(?:ફોટો|photo)(?![\p{L}\p{M}\p{N}])/giu, "food photo")
      .replace(/(?<![\p{L}\p{M}\p{N}])(?:વેઇટ|વેઈટ|વેટ|wait|weight)\s+(?:લોસ|લૉસ|loss)(?![\p{L}\p{M}\p{N}])/giu, "weight loss")
      .replace(/(?<![\p{L}\p{M}\p{N}])બ્રેકફાસ્ટ\s+ફોટો(?![\p{L}\p{M}\p{N}])/gu, "breakfast photo")
      .replace(/(?<![\p{L}\p{M}\p{N}])લંચ\s+ફોટો(?![\p{L}\p{M}\p{N}])/gu, "lunch photo")
      .replace(/\bwait\s+update\b/giu, "weight update")
      .replace(/(?<![\p{L}\p{M}\p{N}])કોનો\s+(?=weight update\b)/gu, "કોનું ")
      .replace(/(?<![\p{L}\p{M}\p{N}])(?:વ્હીકલી|વીકલી)\s+સર્વ[ેિ]\s+પેન્ડિંગ(?![\p{L}\p{M}\p{N}])/gu, "weekly survey pending")
      .replace(/(?<![\p{L}\p{M}\p{N}])(?:ઇનાક્ટિવ|ઇનએક્ટિવ)\s+ક્લાયન્ટ્સ(?![\p{L}\p{M}\p{N}])/gu, "inactive clients")
      .replace(/(?<![\p{L}\p{M}\p{N}])ફોલોઅપ\s+કોલ(?![\p{L}\p{M}\p{N}])/gu, "follow-up call");
  }
  function setupAskVoice(dialog, input) {
    const button = dialog.querySelector("[data-ask-mic]");
    const status = dialog.querySelector("[data-ask-voice-status]");
    const label = "🎙️ ગુજરાતી બોલો";
    let stream, recorder, worker, timer, audio;
    const stopTracks = () => stream?.getTracks().forEach(track => track.stop());
    function reset(message) {
      clearTimeout(timer);
      stopTracks();
      recorder = null;
      button.disabled = false;
      button.textContent = label;
      status.textContent = message;
    }
    function fail(error) {
      worker?.terminate();
      worker = null;
      reset(error?.name === "NotAllowedError"
        ? "માઇકની પરવાનગી આપો અથવા પ્રશ્ન ટાઇપ કરો."
        : "અવાજથી લખાણ બનાવી શકાયું નહીં. ફરી બોલો અથવા પ્રશ્ન ટાઇપ કરો.");
    }
    button.onclick = async () => {
      if (recorder?.state === "recording") {
        button.disabled = true;
        recorder.stop();
        stopTracks();
        return;
      }
      if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder ||
          !window.AudioContext || !window.OfflineAudioContext || !window.DecompressionStream) {
        status.textContent = "આ બ્રાઉઝરમાં માઇક ઉપલબ્ધ નથી. પ્રશ્ન ટાઇપ કરો.";
        return;
      }
      button.disabled = true;
      status.textContent = "માઇકની પરવાનગીની રાહ જોઈ રહ્યા છીએ…";
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (!dialog.open) { stopTracks(); return; }
        audio = new AudioContext();
        recorder = new MediaRecorder(stream);
        const chunks = [];
        recorder.ondataavailable = event => {
          if (event.data.size) chunks.push(event.data);
        };
        recorder.onerror = () => {
          audio?.close().catch(() => {});
          audio = null;
          fail();
        };
        recorder.onstop = async () => {
          clearTimeout(timer);
          stopTracks();
          if (!dialog.open || !audio) return;
          button.disabled = true;
          status.textContent = "લખાણ બનાવી રહ્યા છીએ… પહેલી વાર મોડેલ ડાઉનલોડ થશે.";
          const context = audio;
          try {
            const buffer = await context.decodeAudioData(await new Blob(chunks).arrayBuffer());
            const offline = new OfflineAudioContext(1, Math.max(1, Math.ceil(buffer.duration * 16000)), 16000);
            const source = offline.createBufferSource();
            source.buffer = buffer;
            source.connect(offline.destination);
            source.start();
            const pcm = (await offline.startRendering()).getChannelData(0);
            if (!dialog.open) return;
            if (!worker) {
              worker = new Worker("./assets/pdc-tinyasr-worker.js");
              worker.onerror = fail;
              worker.onmessageerror = fail;
              worker.onmessage = ({ data }) => {
                if (!dialog.open) return;
                if (data.error) { fail(); return; }
                if (data.transcript) {
                  input.value = normalizeAskTranscript(data.transcript).slice(0, input.maxLength);
                  input.focus();
                }
                reset(data.transcript ? "લખાણ ચેક કરીને પ્રશ્ન મોકલો." : "અવાજ ઓળખાયો નહીં. ફરી બોલો.");
              };
            }
            worker.postMessage(pcm, [pcm.buffer]);
          } catch (error) {
            if (dialog.open) fail(error);
          } finally {
            if (audio === context) {
              audio = null;
              await context.close().catch(() => {});
            }
          }
        };
        recorder.start();
        button.disabled = false;
        button.textContent = "રેકોર્ડિંગ બંધ કરો";
        status.textContent = "બોલો… વધુમાં વધુ 20 સેકન્ડ.";
        timer = setTimeout(() => button.click(), 20000);
      } catch (error) {
        audio?.close().catch(() => {});
        audio = null;
        fail(error);
      }
    };
    dialog.addEventListener("close", () => {
      clearTimeout(timer);
      if (recorder?.state === "recording") recorder.stop();
      stopTracks();
      worker?.terminate();
      audio?.close().catch(() => {});
      audio = null;
    });
  }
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
      '<div class="ask-voice"><button class="ghost-button" type="button" data-ask-mic>🎙️ ગુજરાતી બોલો</button>'+
      '<small data-ask-voice-status role="status"></small></div>'+
      '<div class="ask-actions"><small></small><button class="primary-button" type="submit">Ask PDC</button></div>'+
      '<div class="ask-examples"></div><details><summary>More questions</summary><div class="ask-examples"></div></details>'+
      '<section id="askResult" aria-live="polite" tabindex="-1"></section></form>';
    const form=dialog.querySelector("form"), select=form.querySelector("select"), input=form.querySelector("input");
    const result=form.querySelector("section"), submit=form.querySelector('[type="submit"]');
    setupAskVoice(dialog, input);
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
