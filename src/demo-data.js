// Synthetic call transcripts used when no Gong credentials are configured.
// All companies, people and quotes are invented. Calls 1 and 2 overlap on
// single sign-on and audit logs, so the second call shows duplicate handling.
export const DEMO_CALLS = {
  'demo-001': {
    title: 'Acme Corp - security review call',
    date: '2026-11-10',
    transcript: `Maya Chen (Acme Corp, Head of IT): Thanks for making time. Before we renew, our security team has two blockers.
Sam Rivera (Sales Engineer): Happy to dig in. What are they?
Maya Chen: First, single sign-on. We run everything through Okta and our policy says no app without SAML SSO. Right now our admins use separate passwords and that fails our audit.
Sam Rivera: Understood. How soon do you need it?
Maya Chen: Before our March renewal. Without SSO, I can't get sign-off from security.
Sam Rivera: Got it. What's the second one?
Maya Chen: Audit logs. We need to export who changed what, ideally to our SIEM. Right now we screenshot things for the auditors, which is painful.
Sam Rivera: Anything else we should know?
Maya Chen: We're also looking at Globex Platform. They already have SSO and a log export API. I'd rather stay with you, but I need these two things.
Sam Rivera: Thanks, Maya. I'll take both to our product team and send you a timeline. Can we reconnect in two weeks?
Maya Chen: Yes. Please send the roadmap before then.`,
  },
  'demo-002': {
    title: 'Brightwave Analytics - onboarding follow-up',
    date: '2026-11-17',
    transcript: `Priya Nair (Brightwave Analytics, VP Operations): Overall the team likes the product. A few things are holding back rollout to the other departments.
Jordan Lee (Customer Success): Tell me everything.
Priya Nair: We use Azure AD, and we need people to sign in with SSO. Right now only my small team has accounts because creating users manually doesn't scale.
Jordan Lee: That makes sense. Is it a blocker?
Priya Nair: For the rollout to finance and legal, yes. They won't use anything outside our identity provider.
Jordan Lee: Okay. Anything else?
Priya Nair: Our compliance lead also wants an audit trail of admin actions. Not urgent, but she asked twice.
Jordan Lee: Noted. How is the team finding the dashboards?
Priya Nair: Honestly great. Setup was easy, and support has been quick. We have no complaints there.
Jordan Lee: Great to hear. I'll pass the SSO and audit trail requests to product.
Priya Nair: Thanks. If SSO ships in January we can sign the expansion in our renewal.`,
  },
  'demo-003': {
    title: 'Northstar Logistics - escalation call',
    date: '2026-11-19',
    transcript: `Daniel Okafor (Northstar Logistics, CTO): I'll be direct. Our Salesforce sync has been failing for three weeks and it's affecting our renewal decision.
Alex Morgan (Account Executive): I'm sorry to hear that. Can you describe what's failing?
Daniel Okafor: Opportunities stop syncing after about 200 records. Our sales team is re-entering data by hand. Finance is asking why we are paying for this.
Alex Morgan: Has support been looking at it?
Daniel Okafor: We opened a ticket two weeks ago. We got a generic reply and nothing since. That's frustrating.
Alex Morgan: I'll escalate today. When is your renewal?
Daniel Okafor: The end of December. If this isn't fixed by mid-month, we'll move to Bridgeline Sync. They offered a migration discount.
Alex Morgan: Understood. Anything on the feature side?
Daniel Okafor: A bulk edit option for shipments would save my team hours. That's nice to have, though, not urgent.
Alex Morgan: I'll make sure product hears that. I'll update you tomorrow on the sync issue.
Daniel Okafor: Please do.`,
  },
};

// Call 4 repeats the single sign-on request from a third account, which takes
// the revenue behind it past the priority threshold, and adds a brand new
// signal (offline mode) so a fresh issue and graph entry are created.
DEMO_CALLS['demo-004'] = {
  title: 'Cobalt Retail - quarterly business review',
  date: '2026-11-24',
  transcript: `Elena Marquez (Cobalt Retail, COO): Overall we're happy, but our store managers keep running into the same two problems.
Chris Doyle (Customer Success): Go ahead, I'm taking notes.
Elena Marquez: First, our regional managers can't sign in with our corporate identity. We use Okta and everyone expects single sign-on. Managing separate logins for 300 store staff is a nightmare.
Chris Doyle: Understood. Is that a blocker for the next phase?
Elena Marquez: It is. We can't roll out to more stores until SSO is in place. Security has told us that directly.
Chris Doyle: And the second problem?
Elena Marquez: Many of our stores have patchy Wi-Fi. When the connection drops, the mobile app stops working and staff lose their entries. We need an offline mode that syncs later.
Chris Doyle: That's very helpful. How urgent is it?
Elena Marquez: It's our top request after SSO. Staff have complained about lost data three times this month.
Chris Doyle: Any other concerns?
Elena Marquez: No, support has been responsive. Please share a timeline for both before our February renewal.
Chris Doyle: I will. Thank you, Elena.`,
};

// Call 5 is used to test the automatic path, where a call is processed when
// it completes. It repeats the audit-log request and adds a new signal.
DEMO_CALLS['demo-005'] = {
  title: 'Helix Biotech - renewal planning call',
  date: '2026-11-25',
  transcript: `Dr. Anita Rao (Helix Biotech, Director of Lab Operations): Thanks for joining. We want to renew, but our compliance team has a few requirements.
Marcus Webb (Account Executive): Of course. What do they need?
Anita Rao: First, a full audit trail of who changed what. Our quality auditors ask for it every quarter, and right now we export spreadsheets by hand.
Marcus Webb: Understood. Is that a blocker for renewal?
Anita Rao: It is for the regulated labs. Without an audit trail, they can't use the product.
Marcus Webb: What else?
Anita Rao: Granular role permissions. Today everyone is either an admin or a viewer. Our lab technicians should only edit their own lab's records.
Marcus Webb: That makes sense. How urgent is that one?
Anita Rao: Important, but we could live with it for a quarter. We're also comparing you with Lumina Suite, which already has role-based access.
Marcus Webb: Thank you for the honesty. I'll take both to our product team.
Anita Rao: Please send a timeline before our April renewal.`,
};

// Call 6 tests duplicate matching. Its wording avoids the titles of existing
// issues: "keep working without a connection" is the offline mode request,
// and "log in with our Google accounts" is the single sign-on request.
DEMO_CALLS['demo-006'] = {
  title: 'Orion Foods - warehouse rollout check-in',
  date: '2026-11-26',
  transcript: `Ravi Menon (Orion Foods, Head of Operations): Thanks for the time. The rollout is going well, but three things are slowing us down.
Dana Cole (Customer Success): Let's hear them.
Ravi Menon: Our warehouse floor has dead zones with no signal. When the tablets lose their connection, people can't record anything until they walk back. We need them to keep working without a connection and have everything catch up later.
Dana Cole: How often does that happen?
Ravi Menon: Every shift. Staff have started writing things on paper, which defeats the purpose.
Dana Cole: Understood. What's next?
Ravi Menon: Everybody here logs in with their Google Workspace account. Asking people to remember a separate password for your tool is a hassle, and it blocks us from adding the night shift.
Dana Cole: And the third?
Ravi Menon: A weekly emailed summary for the shift managers. Right now they have to open the dashboard to see how the week went.
Dana Cole: That's useful feedback. I'll share all three with product.
Ravi Menon: Please send a timeline before our May renewal.`,
};

// Call 7 checks that a low-urgency request from a large account is not raised
// on revenue alone, and that a newly generated brief links its issues.
DEMO_CALLS['demo-007'] = {
  title: 'Vertex Mining - executive sponsor review',
  date: '2026-11-26',
  transcript: `Helena Voss (Vertex Mining, VP of Technology): Thank you for joining. We are a strategic account for you, and I want to be clear about priorities.
Omar Hassan (Account Executive): Please do.
Helena Voss: Our one hard requirement is EU data residency. Our legal team will not let us keep customer records outside the EU after January, so the product must store our data in an EU region.
Omar Hassan: Understood. Is that a condition of renewing?
Helena Voss: Yes. Without it we cannot renew in June.
Omar Hassan: Anything else we should capture?
Helena Voss: A dark mode would be nice for the control room operators. It is a nice-to-have, not urgent at all, so please don't let it distract from the residency work.
Omar Hassan: That's clear. I'll bring the residency requirement to our product leadership.
Helena Voss: Thank you. Please send a dated plan within two weeks.`,
};

DEMO_CALLS['demo-008'] = {
  title: 'Summit Freight - expansion check-in',
  date: '2026-12-09',
  transcript: `Tomas Reyes (Summit Freight, Director of Operations): Thanks for the time. The rollout across our depots is going well, but I need to raise a few things before we sign the expansion.
Nina Patel (Customer Success): Please, go ahead.
Tomas Reyes: Our depot managers all use Okta. Right now each of them has a separate password for your product, and our security team flagged that. We need single sign-on with SAML before the expansion goes through.
Nina Patel: Is that a hard requirement?
Tomas Reyes: Yes. Security will not approve the expansion without SSO.
Nina Patel: Understood. What else?
Tomas Reyes: Our drivers are often in areas with no signal. They need to mark deliveries complete offline and have it sync later. Right now the mobile screen just spins.
Nina Patel: Is that blocking you?
Tomas Reyes: It is not blocking, but it is the number one complaint from the field. Drivers lose a lot of time re-entering data.
Nina Patel: Anything about the competition?
Tomas Reyes: Initech Fleet demoed an offline mode last month. I am not moving yet, but my CFO asked me to compare.
Nina Patel: I'll send you our mobile roadmap and set up a call with product next week.
Tomas Reyes: Great. By the way, the onboarding team was fantastic and the dashboards are exactly what we wanted.`,
};

DEMO_CALLS['demo-009'] = {
  title: 'Harbor Insurance - pilot review',
  date: '2026-12-10',
  transcript: `Grace Whitfield (Harbor Insurance, Head of Claims Technology): Thanks for joining. The pilot with our claims team has gone better than we hoped.
Marcus Cole (Account Executive): Great to hear. Anything holding you back from a wider rollout?
Grace Whitfield: One thing. Our company policy says every application must sign in through our Microsoft Entra identity provider. Right now our claims handlers would need separate passwords, so single sign-on is a hard requirement before we can roll this out to the other 400 users.
Marcus Cole: Understood. Is there a date attached to that?
Grace Whitfield: Our security committee meets in January. Without SAML single sign-on I cannot get approval to expand the pilot.
Marcus Cole: Anything else?
Grace Whitfield: No, everything else has been excellent. The team loves the dashboards.
Marcus Cole: I'll follow up with our SSO status this week.`,
};

DEMO_CALLS['demo-010'] = {
  title: 'Pinecrest Health - compliance review',
  date: '2026-12-11',
  transcript: `Dr. Anita Rao (Pinecrest Health, Director of Compliance): Thanks for meeting. We are happy with the product overall, but our compliance team has two gaps.
Luis Ortega (Customer Success): Let's hear them.
Dr. Anita Rao: First, we need a read-only auditor role so our compliance team can see everything without being able to change anything. Today the only way to give them access is to make them full admins, and our policy does not allow that.
Luis Ortega: How urgent is that?
Dr. Anita Rao: It is required before our next external audit in February.
Luis Ortega: Understood. And the second?
Dr. Anita Rao: We also need audit logs we can export to our SIEM, because right now we screenshot things for the auditors.
Luis Ortega: Anything else?
Dr. Anita Rao: Can you send me the pricing for the extra seats we discussed? Other than that, the team really likes the reporting.
Luis Ortega: I'll send the pricing today and bring both requests to product.`,
};

// Returns a short list of the available demo calls.
export function listDemoCalls() {
  return Object.entries(DEMO_CALLS).map(([callId, call]) => ({
    callId,
    title: call.title,
    date: call.date,
  }));
}
