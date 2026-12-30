// Synthetic, in-memory CRM records. Each call builds a fresh dataset.
const firstNames = [
  "Aarohi", "Manan", "Krisha", "Chirag", "Riddhi", "Nirav", "Dhwani",
  "Sahil", "Hiral", "Dhruv", "Mansi", "Bhavin", "Jinal", "Harsh",
  "Aditi", "Kunal", "Riya", "Darshan", "Kinjal", "Pranav", "Isha",
  "Vaibhav", "Sneha", "Ankit", "Mihika", "Yash", "Shreya", "Vivek",
  "Foram", "Rohan", "Pooja", "Dev", "Aashka", "Sanket", "Ruchi",
  "Meet", "Jhanvi", "Varun", "Niyati", "Arjun", "Shivani", "Karan",
  "Anjali", "Mihir", "Sakshi", "Jay", "Avni", "Ronak", "Aarna",
];
const surnames = ["Trivedi", "Patel", "Gandhi", "Bhatt", "Modi", "Vyas", "Joshi",
  "Panchal", "Soni", "Parikh", "Thakkar", "Dave", "Pandya", "Jain", "Dalal", "Shah", "Shukla"];
const cities = ["Ahmedabad", "Surat", "Vadodara", "Rajkot", "Anand", "Gandhinagar",
  "Mumbai", "Bhavnagar", "Navsari", "Pune", "Jamnagar"];
const campaigns = [
  ["Instagram Organic", "Profile enquiry after a meal planning reel"],
  ["Healthy Forever", "Healthy Forever workshop enquiry form"],
  ["Client Referral", "Shared by an existing coaching client"],
  ["ISHF", "Interest form from an ISHF programme session"],
  ["Direct Enquiry", "Request for a callback from the website"],
];
const campaignSequence = [0,1,2,3,4,0,1,0,2,3,1,0,1];
const productSequence = [0,1,2,3,0,1,0,3,2,1,0];
const interests = [
  "meal planning for busy workdays", "vegetarian meal options", "weekly progress reviews",
  "a flexible routine while travelling", "a plan that works with family meals",
  "evening appointments", "the next available start date", "weekend consultations",
];
const declines = [
  "Has already joined another programme.", "The fee is outside the current budget.",
  "Prefers an in-person service closer to home.", "Cannot commit to the schedule.",
];
const products = [
  ["3-Month PDC", 15000, 3, "pdc"],
  ["1-Month PDC", 7500, 1, "pdc"],
  ["One-Time Diet", 3000, 1, "general"],
  ["ISHF Programs", 12000, 1, "general"],
];
// Each purchase specifies the product index and the balance left to collect.
const purchases = [
  [0,3500], [3,5000], [1,3000], [1,2500], [0,5000], [2,2000], [3,4000],
  [2,0], [3,0], [0,0], [1,0], [0,0], [2,0], [0,0], [1,0],
];
const pipeline = [
  ["New", 42], ["Contact Attempted", 16], ["Invalid Number", 2],
  ["Connected", 20], ["Interested", 25], ["Proposal Sent", 15],
  ["Purchased", purchases.length], ["Not Interested", 12],
].flatMap(([stage, count]) => Array(count).fill(stage));
const overdue = new Set([44,46,47,50,62,64,72,82,89,93,109,113]);
const day = 86400000, minute = 60000, ist = 330 * minute;

export function createSalesDemo(now = new Date()) {
  const user = { role: "admin", id: "sales-demo-admin", name: "Demo Admin" };
  const team = ["Nisha Shah", "Parth Desai", "Kavya Mehta"].map((name, i) => ({
    id: `sales-demo-rep-${i + 1}`, name, role: "salesperson", active: true,
  }));
  const services = products.map(([name, price, months, kind], i) => ({
    id: `sales-demo-service-${i + 1}`, name, price, months, kind, active: true,
    deliveryOwner: kind === "pdc" ? "" : "Demo Programme Team",
  }));
  const leads = [], calls = [], sales = [], activities = [], completedFollowups = [];
  const followupsLeft = [9,6,3]; // Additional follow-ups after first-call connections.
  const clock = now.getTime();
  const midnight = Math.floor((clock + ist) / day) * day - ist;
  const stamp = (daysAgo, minutes) => new Date(midnight - daysAgo * day + minutes * minute).toISOString();
  // Use completed business days for histories, even when viewed just after midnight.
  const latestDay = clock < midnight + 1110 * minute ? 1 : 0;
  const elapsedMinutes = Math.floor((clock - midnight) / minute);

  pipeline.forEach((stage, i) => {
    const code = String(i + 1).padStart(3, "0");
    const leadId = "sales-demo-lead-" + code;
    const newLead = stage === "New";
    // The reps have different incoming queues and callback workloads.
    const rep = newLead && i >= 24 ? team[i < 32 && i % 2 === 0 ? 1 : 2] :
      i >= 55 && i <= 58 ? team[0] : team[i % team.length];
    const purchase = stage === "Purchased" ? purchases[sales.length] : null;
    const service = services[purchase ? purchase[0] : productSequence[i % productSequence.length]];
    const [source, sourceDetails] = campaigns[campaignSequence[i % campaignSequence.length]];
    const topic = interests[i % interests.length];
    const invalid = stage === "Invalid Number";
    const declined = stage === "Not Interested";
    const open = !invalid && !declined && !purchase;
    const eventAge = purchase ? sales.length * 3 : (i * 7) % 23;
    const daysAgo = Math.max(eventAge + latestDay, overdue.has(i) ? 4 : 0);
    const createdAt = newLead
      ? stamp(i % 6, i % 6 ? 540 + i * 9 : Math.floor(elapsedMinutes * (i + 1) / 42))
      : stamp(daysAgo + 2, 545 + i * 19 % 470);
    const followUpAt = open ? stamp(overdue.has(i) ? 1 + i % 3 : -1 - i % 5, 600 + i * 17 % 420) : "";
    const reason = invalid ? "The number on the enquiry form is invalid." : declined ? declines[i % 4] : "";
    const lead = {
      id: leadId, name: firstNames[i % firstNames.length] + " " + surnames[i % surnames.length],
      phone: "•••••• " + String(1001 + i), city: cities[(i + Math.floor(i / 11)) % cities.length],
      assignedTo: rep.id, stage, priority: stage === "Proposal Sent" || purchase ? "Hot" : open ? "Warm" : "Cold",
      serviceId: service.id, service: service.name, source, sourceDetails, reason,
      notes: `${service.name} enquiry about ${topic}.` + (newLead ? " First callback pending." : ""),
      createdAt, updatedAt: createdAt, followUpAt,
    };
    leads.push(lead);
    const event = {
      leadId, actorId: rep.id, actorName: rep.name,
      serviceId: service.id, serviceName: service.name, sourceName: source,
    };
    function activity(type, text, at) {
      activities.push({ ...event, id: `${leadId}-${type}`, type, text, createdAt: at });
      lead.updatedAt = at;
    }
    activity("created", `Enquiry received via ${source}. Assigned to ${rep.name}.`, createdAt);
    if (newLead) return;

    const callTime = stamp(daysAgo, 570 + i * 47 % 360);
    if (declined) {
      activity("reply", `Declined by written reply. ${reason}`, callTime);
      return;
    }
    // The first 17 retries add a failed attempt before a successful callback.
    const connected = stage !== "Contact Attempted" && !invalid;
    const retry = connected && i < 128 && i % 4 === 0;
    if (!connected || retry) {
      const outcome = invalid ? "Invalid Number" : i % 3 ? "No Answer" : "Switched Off";
      const at = retry ? stamp(daysAgo + 1, 630 + i * 11 % 390) : callTime;
      calls.push({
        ...event, id: leadId + "-attempt", createdAt: at, outcome, durationSeconds: 0,
        stage: invalid ? "Invalid Number" : "Contact Attempted", reason,
        notes: invalid ? "Check the original form for an alternate number." :
          outcome === "No Answer" ? "No response on the first attempt. Retry at the next available slot." :
          "Phone switched off. A callback has been scheduled.",
        followUpAt: retry ? callTime : followUpAt,
      });
      lead.updatedAt = at;
      if (!connected) return;
    }

    const notes = purchase ? `Chose ${service.name}. Reviewed the fee and start date.` :
      stage === "Proposal Sent" ? `Sent the ${service.name} proposal. Confirm the preferred start date.` :
      stage === "Interested" ? `Interested in ${service.name}. Send options for ${topic}.` :
      `Discussed ${topic}. Requested time to decide before the next call.`;
    calls.push({
      ...event, id: leadId + "-connected", createdAt: callTime, outcome: "Connected",
      durationSeconds: 180 + (i * 7 % 25) * 12 + [36,-36,0][i % 3],
      stage: purchase ? "Proposal Sent" : stage, notes, followUpAt, reason: "",
    });
    lead.updatedAt = callTime;
    const repIndex = i % team.length;
    if (retry || followupsLeft[repIndex] > 0) {
      if (!retry) followupsLeft[repIndex]--;
      const at = stamp(daysAgo, 975 + i % 45);
      const text = retry ? "Completed the scheduled callback and answered the enquiry." :
        `Shared the requested ${service.name} details after the call.`;
      completedFollowups.push({ id: leadId + "-followup", leadId, actorId: rep.id, createdAt: at, notes: text });
      activity("followup_completed", text, at);
    }
    if (purchase) {
      const balance = purchase[1];
      const confirmedAt = stamp(daysAgo, 1110);
      sales.push({
        id: leadId + "-sale", leadId, salespersonId: rep.id, sourceName: source,
        serviceId: service.id, serviceName: service.name, serviceKind: service.kind,
        plan: service.name, months: service.months, amount: service.price, received: service.price - balance,
        paymentMode: ["UPI","Online","Card","Bank Transfer"][i % 4], payments: [],
        nutritionist: service.kind === "pdc" ? "Demo Nutrition Team" : "",
        deliveryOwner: service.deliveryOwner, clientId: service.kind === "pdc" ? leadId + "-client" : "",
        startDate: stamp(daysAgo - 1, 600).slice(0,10),
        createdAt: stamp(daysAgo, 1080), confirmedAt, confirmed: true,
      });
      activity("purchase", balance ? "First instalment received. Balance due at onboarding." :
        "Payment received in full. Onboarding confirmed.", confirmedAt);
    }
  });
  return { user, users: [user, ...team], services, leads, calls, sales, activities, completedFollowups, isDemo: true };
}
