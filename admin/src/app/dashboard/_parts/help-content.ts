// The words of My Account → Help & Support (HelpSupport.tsx): what the Partner
// Portal does, and the questions EPCs ask most, searched from the question bar (searchHelp). Answers follow the portal as built
// (the team guide, 07/12/2026); keep them in step when a feature changes.
// Only the positive side: never say what the portal can't do (the user, 10/12/2026).

import type { ICON, GROUP_ICON } from "@/components/partner/PartnerShell";

export type HelpIcon = keyof typeof ICON | `group.${keyof typeof GROUP_ICON}`;
// k: extra words people type for this (not shown) — found like the title.
export type HelpFeature = { icon: HelpIcon; title: string; text: string; where: string; k?: string };

export const HELP_FEATURES: HelpFeature[] = [
  { icon: "home", title: "Dashboard", where: "Dashboard → Dashboard",
    text: "Your business on one page: projects, the sales pipeline, today's follow-ups, customer payments due and insurance due." },
  { icon: "leads", title: "Leads", where: "My Business → Leads",
    text: "Add every enquiry, set a follow-up date and move each lead from New to Won. A red count reminds you of follow-ups due." },
  { icon: "quotation", title: "Quotations", where: "My Business → Quotation",
    text: "Make a quotation in minutes with GST, subsidy, savings and EMI worked out. Start from a photo of the electricity bill, download the PDF or send a link the customer can accept online." },
  { icon: "projects", title: "Projects", where: "My Business → Project",
    text: "Follow each installation stage by stage, add site photos and documents, record payments, give jobs to your site staff and filter your projects by DISCOM.",
    k: "discom k number consumer" },
  { icon: "invoices", title: "Invoices", where: "My Business → Invoice",
    text: "Issue GST invoices with your logo, stamp and bank details, and download them as PDF." },
  { icon: "loans", title: "Solar loans", where: "Loan → Loan Applications",
    text: "Apply for your customer's solar loan through a simple chat, upload the documents and follow the case on Loan Case Tracking until it is disbursed." },
  { icon: "insurance", title: "Insurance", where: "Insurance",
    text: "Apply for solar plant insurance for your customers and renew each policy before it ends." },
  { icon: "emi", title: "EMI calculator", where: "Dashboard → EMI calculator",
    text: "Show a customer the monthly EMI and subsidy for their system before they decide." },
  { icon: "group.insights", title: "Business Insights", where: "Business Insights",
    text: "Lead, quotation, project and loan figures with monthly charts." },
  { icon: "documents", title: "Document pending", where: "Loan → Document pending",
    text: "Messages and document requests from the Capital Craft team. The red count shows what is waiting for you." },
  { icon: "group.account", title: "Team Members", where: "My Account → Team Members",
    text: "Give each person their own login with a role (CEO, Manager, Sales, Viewer or Site staff), tick the features they use and choose whether they see everyone's work or only their own.",
    k: "staff employee user login role access permission rights" },
  { icon: "settings", title: "Business Profile", where: "My Account → Business Profile",
    text: "Your company details, logo, signature, stamp, invoice prefix and UPI ID, used on every quotation and invoice." },
  { icon: "group.account", title: "Subscription & Billing", where: "My Account → Subscription & Billing",
    text: "Your Ultra plan: what it includes and its price, monthly or annually. Ultra comes with a 30-day free trial.",
    k: "plan subscription billing price trial free ultra" },
  { icon: "group.account", title: "Help & Support", where: "My Account → Help & Support",
    text: "Type your question to see the answers at once, or message the Capital Craft team.",
    k: "help support question contact" },
];

export type HelpTopic = "login" | "sales" | "projects" | "loans" | "team" | "plan";
export const HELP_TOPICS: { key: HelpTopic; label: string }[] = [
  { key: "login", label: "Login & account" },
  { key: "sales", label: "Leads & quotations" },
  { key: "projects", label: "Projects & invoices" },
  { key: "loans", label: "Loans & insurance" },
  { key: "team", label: "Team members & roles" },
  { key: "plan", label: "Plan & billing" },
];

export type HelpFaq = { topic: HelpTopic; q: string; a: string; k?: string };
export const HELP_FAQS: HelpFaq[] = [
  // Login & account
  { topic: "login", q: "How do I send the Capital Craft team a screenshot of a problem?",
    a: "Press \"Message the Capital Craft team\" on this page, describe what happened and attach up to 4 pictures: JPG, PNG or WEBP, each under 7 MB. To paste a screenshot, click inside the \"What's the problem?\" box and press Ctrl+V, or press \"Add\" under \"Pictures\" to pick the file.",
    k: "photo picture attach image file paste ctrl size mb big large" },
  { topic: "login", q: "How do I get help or talk to the Capital Craft team?",
    a: "Type your question in the bar on My Account → Help & Support and the answers show as you type. For anything else, press \"Message the Capital Craft team\", write your question and send it. The team gets back to you on your mobile.",
    k: "contact support phone number call reply answer message cc team" },
  { topic: "login", q: "It's asking for a password and I don't have one.",
    a: "The Capital Craft team sets your company's first password and emails it to you. A team member gets theirs from their CEO or Manager by Email or WhatsApp. The first time you log in with it, the portal asks you to set your own." },
  { topic: "login", q: "Why was I logged out?",
    a: "For your security, a login ends after 12 hours, or after 1 hour with no activity. Just log in again. If you're a team member and still can't get in, ask your CEO or Manager to check that your login is switched on." },
  { topic: "login", q: "Can I change my GSTIN, PAN or bank account?",
    a: "Yes. Send us the new details with \"Message the Capital Craft team\" on this page and the team will update them for you. We verified these details when you joined, so we keep them safe on our side." },
  { topic: "login", q: "Can my staff use Help & Support and Subscription & Billing?",
    a: "Yes. CEOs, Managers, Sales and Viewers all have My Account → Help & Support and Subscription & Billing. In Help & Support they press \"Message the Capital Craft team\", and the team gets back to them on their mobile. Site staff work in Projects.",
    k: "sales message send capital craft team also page" },
  { topic: "login", q: "It says \"You have many open messages already\".",
    a: "Your company has many messages open with the Capital Craft team. The team gets back to you on those first, and then you can send a new one." },
  { topic: "login", q: "Can I type my question in Hindi?",
    a: "Yes, type it in English letters, for example \"discom kaise badle\". You can also press \"Message the Capital Craft team\" and write in your own words.",
    k: "hinglish language english" },
  { topic: "login", q: "Who is my relationship manager?",
    a: "See \"Your relationship managers\" on your Dashboard.",
    k: "rm" },

  // Leads & quotations
  { topic: "sales", q: "Is the customer's mobile number compulsory on a lead?",
    a: "Only the name is needed to save a lead. Add the mobile number to message the customer on WhatsApp straight from the lead." },
  { topic: "sales", q: "It says the customer already applied for a loan through another partner. Who is it?",
    a: "To protect every customer's privacy, the other application's details stay private. You can save the lead and carry on." },
  { topic: "sales", q: "How do I add subsidy to my quotation?",
    a: "The portal adds the subsidy by itself on a Residential quotation with DCR modules for an On-grid or Hybrid system. Set Kind, Solar modules (DCR) and System type." },
  { topic: "sales", q: "Why is GST 8.9% and not 5% or 18%?",
    a: "A solar plant is taxed 70% at 5% and 30% at 18%, which works out to 8.9% overall. To tax each item at its own rate, switch the bill of material to \"Per item\"." },
  { topic: "sales", q: "Our logo is not on the quotation PDF.",
    a: "The PDF uses the branding in My Account → Business Profile → Branding. A CEO or Manager uploads the logo there. Then download the PDF again." },
  { topic: "sales", q: "I sent the quotation on WhatsApp but it still says Draft.",
    a: "Open the quotation and press \"WhatsApp\" to send it, and a Draft moves to Sent by itself. If you shared it another way, pick \"Sent\" in the status next to the quotation number." },
  { topic: "sales", q: "Does the customer need an OTP to accept the proposal link?",
    a: "No. They open the link, type their full name and tap \"Accept proposal\"." },
  { topic: "sales", q: "How do I make an invoice from a quotation?",
    a: "Set the quotation's status to Approved, or it turns Approved by itself when the customer accepts the proposal link. An \"Invoice\" button then appears on it for CEOs, and for Managers and Sales with the Invoices feature." },
  { topic: "sales", q: "We uploaded our own quotation sample. When will our custom template be ready?",
    a: "The Capital Craft team builds it for you by hand. The tile shows \"We're making your custom template\" until then, and a banner appears on the Quotations page once it's ready." },
  { topic: "sales", q: "How do I give a lead to someone else, or move a leaver's leads?",
    a: "A CEO, or a Manager who sees everyone's work, opens the lead, picks the person in \"Lead owner\" and presses Save. The list shows CEOs, and Managers and Sales with the Leads feature. To see one person's leads, click their row in \"Lead owners\" on the Dashboard. A new lead belongs to whoever adds it.",
    k: "assign reassign transfer move change owner sales person left handover team member" },
  { topic: "sales", q: "Who can delete a lead or a quotation?",
    a: "A CEO, or a Manager who sees everyone's work, can delete any lead or quotation. Sales, and Managers on \"Only their own work\", delete the leads they own and their own quotations while they are still a Draft.",
    k: "delete remove button missing cannot sales person" },
  { topic: "sales", q: "Where is the \"Lead owner\" column?",
    a: "The \"Lead owner\" column shows for people who see everyone's work: CEOs, and anyone set to \"Everyone's work\" in Team Members. Ask your CEO or Manager to choose \"Everyone's work\" for you.",
    k: "column show hidden table" },
  { topic: "sales", q: "How many leads does each sales person have?",
    a: "The \"Lead owners\" card on your Dashboard lists each owner with their Leads, Won and Follow-ups due. Click a row to see their leads. It shows for people with \"Everyone's work\" and the Leads feature. Business Insights → Lead Conversion → \"By team member\" also counts leads by person.",
    k: "count per wise report" },
  { topic: "sales", q: "How do I show leads to a Sales person?",
    a: "Tick \"Leads\" for them in Team Members. They see the leads they own; choose \"Everyone's work\" to show them every lead. To give them a lead, a CEO, or a Manager who sees everyone's work, picks them in \"Lead owner\".",
    k: "dikhaye dikhana" },

  // Projects & invoices
  { topic: "projects", q: "The customer paid, but Balance due didn't go down.",
    a: "Check that the payment was added as \"From customer\". Money marked \"From lender\" counts against the lender's share." },
  { topic: "projects", q: "How do I give a project to my installer?",
    a: "Add the installer as a team member with the Site staff role. Then a CEO or Manager opens the project, picks them in the \"Site staff\" dropdown and presses Save. Site staff see only the projects given to them." },
  { topic: "projects", q: "We entered the wrong amount on an invoice.",
    a: "A CEO, or a Manager who sees everyone's work, presses \"Cancel\" on it and gives a reason. Then press \"Re-issue\", fix the amount and press \"Re-issue\" in the form. The corrected invoice gets a new number.",
    k: "cancel invoice button missing mistake" },
  { topic: "projects", q: "Our logo, stamp or bank details are missing on the invoice.",
    a: "Your logo and stamp come from My Account → Business Profile → Branding. A CEO or Manager adds them there. Then download the PDF again, as it is rebuilt every time. Bank details are added by the Capital Craft team: send them with \"Message the Capital Craft team\"." },
  { topic: "projects", q: "How do I filter my projects by DISCOM?",
    a: "On My Business → Project, open the \"All DISCOMs\" dropdown next to Live / Completed and pick one. It lists the DISCOMs on your projects, and the counts and search follow your choice. Pick \"All DISCOMs\" to see every project again.",
    k: "discom filter column electricity board jvvnl avvnl jdvvnl vidyut hisaab wise" },
  { topic: "projects", q: "How do I add, change or remove the DISCOM of a project?",
    a: "A CEO, Manager or Sales person opens the project, chooses the DISCOM in the \"DISCOM\" field and presses Save. To remove it, press \"×\" in the field, then Save. If yours isn't listed, type its name and pick \"+ Add\". You can set it on older projects the same way.",
    k: "discom add change set list missing not listed wrong galat clear" },
  { topic: "projects", q: "What is K No. on a project?",
    a: "K No. is the customer's electricity consumer number, printed on their electricity bill as \"K No.\" or \"Consumer No.\". Open the project, type it in \"K No.\" and press Save. It takes up to 30 characters and is optional, so add it whenever you have it. You can search your projects by it.",
    k: "k kno knumber consumer number account bill connection full long length characters" },
  { topic: "projects", q: "Which details are needed to save a project?",
    a: "None are compulsory: customer name, K No., DISCOM, city, size and cost can all be added whenever you have them. If you type a mobile number, use all 10 digits.",
    k: "compulsory mandatory required optional customer name size city zaroori" },
  { topic: "projects", q: "I can't find a project in the list.",
    a: "Search looks inside the side you're on (Live or Completed), the stage tab and the DISCOM you picked. Choose \"All\" and \"All DISCOMs\", then try Completed too. If you see only your own work, ask your CEO or Manager for \"Everyone's work\".",
    k: "search missing not showing find" },
  { topic: "projects", q: "Who can delete a project?",
    a: "A CEO, or a Manager who sees everyone's work. They open the project and press \"Delete\".",
    k: "delete remove project" },
  { topic: "projects", q: "Which DISCOM do I pick for Jaipur, Ajmer or Jodhpur?",
    a: "Jaipur: JVVNL. Ajmer: AVVNL. Jodhpur: JdVVNL. Pick it in the project's \"DISCOM\" field.",
    k: "rajasthan naam" },
  { topic: "projects", q: "Who sees a project's cost and payments?",
    a: "\"Project cost\" and \"Payments\" are for CEOs, Managers, Sales and Viewers with the Projects feature. Site staff work on the stage, site photos, documents and notes. To show someone the money, a CEO or Manager makes them a Viewer or Sales with Projects ticked and \"Everyone's work\".",
    k: "site engineer money amount hidden" },
  { topic: "projects", q: "Whose project is it when \"Create project\" is pressed on a Won lead?",
    a: "When someone who sees everyone's work presses \"Create project\" on a Won lead, the project belongs to the lead's owner. Someone on \"Only their own work\" makes it their own. A lead with no team owner gives the project to whoever pressed the button.",
    k: "owner belong sales" },

  // Loans & insurance
  { topic: "loans", q: "\"Apply for loan\" says Profile Under Review. Why?",
    a: "Your profile is with the lender for approval. Loans open for you as soon as it is approved, and Insurance is open to you already." },
  { topic: "loans", q: "The customer doesn't have one of the documents. Can we still apply?",
    a: "Yes. Tick \"Don't have it\" on that document and continue. Only the Aadhaar, and the PAN of the bill owner, are always needed. The Capital Craft team may ask for the rest later." },
  { topic: "loans", q: "I closed the browser halfway through a loan application. Do I start again?",
    a: "No. Press \"Apply for loan\" again in the same browser with the same login and the chat continues right where you stopped." },
  { topic: "loans", q: "What interest rate will the customer get?",
    a: "The lender confirms the rate after reviewing the case. Until then the portal shows an estimated EMI for each tenure from 1 to 5 years." },
  { topic: "loans", q: "My file shows \"Under review\" for a long time. Is it stuck?",
    a: "\"Under review\" covers every step on the Capital Craft team's side before the lender decides. Open the file to see its timeline, or check Document pending for a message from the team." },
  { topic: "loans", q: "How will I know the Capital Craft team needs something from me?",
    a: "Check Loan → Document pending. The red count in the sidebar and the red dot next to a loan show what is waiting for you." },
  { topic: "loans", q: "My loan was rejected. How do I re-submit?",
    a: "Read the reason in the loan's timeline. Once the Capital Craft team opens the file for changes and sends you a message, a \"Re-submit\" button appears." },
  { topic: "loans", q: "When do we get the 2nd tranche (second disbursement)?",
    a: "Press \"2nd tranche\" on the approved loan, upload the 6 completion documents and press \"Send to Capital Craft\". The second disbursement is released after the Capital Craft team reviews them. The \"2nd tranche\" page shows \"Document review\", and the \"Second disbursement\" amount and date once it is paid. Check Loan → Document pending for any message from the team.",
    k: "sent days ago come long time" },
  { topic: "loans", q: "Which documents are needed for the 2nd tranche?",
    a: "Six: \"Invoice / tax invoice\", \"Customer with panel\", \"Customer with inverter\", \"Customer with meter\", \"Work Completion Report / Commission Report\" and \"DCR certificate\". Take the three customer photos with location on, or with a GPS camera that prints the location. On Loan → Loan Applications, press \"2nd tranche\" on the approved loan, upload them under \"Completion documents\" and press \"Send to Capital Craft\". Anything extra goes in \"Additional documents\".",
    k: "second tranche completion documents list dcr geo tagged location gps photo" },
  { topic: "loans", q: "What is the DCR certificate, now needed for the 2nd tranche?",
    a: "The DCR (Domestic Content Requirement) certificate shows the solar modules and their cells are made in India. It is now one of the 6 completion documents for the 2nd tranche. You get it from the module maker or supplier. Upload it as a PDF or a photo in the \"DCR certificate\" slot. If you already pressed \"Send to Capital Craft\" with 5 documents, the \"DCR certificate\" slot stays open: upload it there and the Capital Craft team sees it.",
    k: "dcr domestic content module certificate sent already five 5 later missing earlier new six" },
  { topic: "loans", q: "How do I renew an insurance policy?",
    a: "From 30 days before a policy ends, press \"Renew\" on it, or on the \"Insurance due\" card on the Dashboard. It starts a new insurance application in the chat." },
  { topic: "loans", q: "\"Send to Capital Craft\" is greyed out. Why?",
    a: "\"Send to Capital Craft\" opens once all 6 completion documents are uploaded, \"DCR certificate\" included. \"Completion documents (5/6)\" means one is still empty: upload it, then press \"Send to Capital Craft\".",
    k: "button upload first completion documents missing showing disabled" },
  { topic: "loans", q: "The customer's modules are non-DCR. What goes in the DCR slot?",
    a: "Press \"Message the Capital Craft team\" and say the modules are non-DCR. The team will tell you what to upload in the \"DCR certificate\" slot.",
    k: "panels panel used non dcr normal" },
  { topic: "loans", q: "Who sees the \"2nd tranche\" button?",
    a: "\"2nd tranche\" shows on approved loans in Loan → Loan Applications for CEOs, and for Managers and Sales with the Loans feature. There they upload the 6 completion documents, \"DCR certificate\" included. Someone on \"Only their own work\" sees the loans they filed; choose \"Everyone's work\" for them in Team Members to show every loan. Site staff add site photos and documents on their projects.",
    k: "sales guy dcr site staff find filed boss" },

  // Team members & roles
  { topic: "team", q: "How do I add a team member?",
    a: "A CEO or Manager goes to My Account → Team Members and presses \"Add user\". Enter the name, 10-digit mobile and email, choose the \"Role\", tick the \"Features\" they use, choose \"Whose work\" and press \"Add user\". Then send them the login by Email or WhatsApp from the box that opens.",
    k: "add new staff employee user login create sales person member employe" },
  { topic: "team", q: "What does a new team member start with?",
    a: "They start as Sales, with every feature ticked and \"Only their own work\". When a CEO picks Manager or Viewer, it moves to \"Everyone's work\". You can change any of it before you press \"Add user\".",
    k: "default first everyone own work features ticked role" },
  { topic: "team", q: "Can my staff log in with my number?",
    a: "Each team member gets their own login (mobile number and password) with the role you choose, under My Account → Team Members. Each login uses its own mobile number; the email can be the same.",
    k: "mobile number already has a login exists same email error two" },
  { topic: "team", q: "How many team members can I add?",
    a: "As many as you need. The Ultra plan has unlimited team members.",
    k: "limit maximum how many users staff" },
  { topic: "team", q: "How do I choose which features a team member can use?",
    a: "On My Account → Team Members, press \"Edit\" on their row. Under \"Features\", tick what they use: Leads, Quotations, Projects, Invoices, Loans, Document pending, Insurance, EMI calculator and Business Insights. \"Select all\" ticks them all. Press Save, and their menu shows those features.",
    k: "features tick permission permision access rights restrict allow limit hide give only select all sirf staff employee change later edit person insights manager" },
  { topic: "team", q: "How do I give someone only Leads and Quotations (or any few features)?",
    a: "Press \"Edit\" on their row in Team Members, untick \"Select all\", then tick just the features they need, for example Leads and Quotations, and press Save.",
    k: "only few some specific hide invoices loans insurance restrict access sirf staff see document pending make sales" },
  { topic: "team", q: "What does \"Whose work\" mean: Everyone's work or Only their own work?",
    a: "\"Everyone's work\" shows the person the whole company's leads, quotations, projects, invoices, loans and insurance. \"Only their own work\" shows them just the ones they made or own, so two such people keep their work separate. Their dashboard and Business Insights count what they see. A Manager with \"Everyone's work\" also changes lead owners, deletes any lead, quotation or project and cancels invoices.",
    k: "whose work everyone own only their difference see all data apne dikhe" },
  { topic: "team", q: "How do I stop two sales people from seeing each other's leads and quotations?",
    a: "Set both to \"Only their own work\" under \"Whose work\" in Team Members. Each then sees only their own leads, quotations, projects, loans and insurance. A new Sales person starts on this already.",
    k: "separate private hide colleague each other other's sales apne sirf dikhe dikhne own" },
  { topic: "team", q: "Can a Manager see everyone's data?",
    a: "Yes. A CEO chooses \"Everyone's work\" for them in Team Members. A new Manager starts with it.",
    k: "manager see all data everything whole company" },
  { topic: "team", q: "What can each role do?",
    a: "CEO: every feature and everyone's work, and runs the whole team and the Business Profile. Manager: the features ticked for them, and runs Sales, Viewers, Site staff and the Business Profile. With \"Everyone's work\" a Manager also changes lead owners, deletes any lead, quotation or project and cancels invoices. Sales: adds and updates work in their features. Viewer: looks at their features and downloads PDFs. Site staff: the projects given to them, where they move the stage and add photos, documents and notes.",
    k: "role ceo manager sales viewer site staff difference between kya kar sakta" },
  { topic: "team", q: "What can a Viewer do?",
    a: "A Viewer opens and reads the features ticked for them, and downloads PDFs such as quotations and invoices. Adding and changing work is done by CEOs, Managers and Sales.",
    k: "viewer view only read edit download pdf see" },
  { topic: "team", q: "What can Site staff do?",
    a: "Site staff see only the projects given to them, under Projects. On those they move the stage, add site photos and documents, and write notes. A CEO or Manager gives them a project from its \"Site staff\" dropdown.",
    k: "site staff installer field technician projects only dikhane leads" },
  { topic: "team", q: "Who can apply for a customer's loan?",
    a: "CEOs, and Managers and Sales with the Loans feature ticked, see \"Apply for loan\". A CEO or Manager ticks Loans for a person on My Account → Team Members.",
    k: "apply loan untick unticked loans feature sales staff" },
  { topic: "team", q: "Can we have more than one CEO?",
    a: "Yes, as many as you like. A CEO chooses the CEO role when adding or editing the person. Every CEO has all features, sees everyone's work and runs the whole team, other CEOs and Managers included. The company's own login is always a CEO.",
    k: "two multiple ceo partner director owner kitne bana remove another delete" },
  { topic: "team", q: "How do I make someone a Manager or a CEO?",
    a: "A CEO presses \"Edit\" on the person's row in Team Members, picks Manager or CEO under \"Role\" and presses Save. Their \"Whose work\" stays as it was, so also choose \"Everyone's work\" if a new Manager should see the whole company's work. Adding or changing a CEO or Manager is done by a CEO.",
    k: "promote change role manager ceo sales only a ceo can add or change" },
  { topic: "team", q: "What can a Manager do in Team Members?",
    a: "A Manager adds and manages Sales, Viewers and Site staff: their features, whose work, passwords and access. They give the features they have themselves, and the \"Everyone's work\" option shows when they see everyone's work. A CEO switches a Manager to \"Everyone's work\" in Team Members. CEOs and Managers are managed by a CEO.",
    k: "manager add sales person another manager ceo can only give the features and work you see yourself edit detail maneger manger option everyone toggle naya user" },
  { topic: "team", q: "A CEO has everything ticked and greyed out. Why?",
    a: "When the \"Role\" is CEO, the features and \"Whose work\" are greyed out: a CEO always has every feature and sees everyone's work. To choose features, pick another role, such as Manager, Sales or Viewer.",
    k: "greyed grey disabled restrict ceo access invoices option tick untick staff" },
  { topic: "team", q: "How do I change my own access?",
    a: "Your access is set on My Account → Team Members: a CEO sets it for Managers, and a CEO or Manager for Sales, Viewers and Site staff. Ask yours to tick the features you need. The company's own login is always a CEO with full access.",
    k: "own access myself change your own error greyed give me removed reduced back manager" },
  { topic: "team", q: "A tab is missing from my menu (Loans, Insurance, Invoices, EMI calculator…).",
    a: "Your menu shows the features your CEO or Manager ticked for you. Ask them to tick it on My Account → Team Members, then open or refresh any page and it appears. The EMI calculator opens from the \"EMI calculator\" button on the Dashboard.",
    k: "missing tab not showing gone disappeared hidden menu empty can't see loans insurance invoice emi document pending business insights option staff removed" },
  { topic: "team", q: "I can't see my colleague's or CEO's leads, quotations or projects.",
    a: "You're set to \"Only their own work\", so you see the work you made or own. A CEO can switch you to \"Everyone's work\" in Team Members. A Manager who sees everyone's work can do it for Sales and Viewers.",
    k: "colleague teammate other people's work ceo made added can't see" },
  { topic: "team", q: "I changed someone's features or role. When does it apply?",
    a: "Straight away. Their menu updates the next time they open or refresh a page; there's no need to log out.",
    k: "apply update when logout login again still sees removed staff invoice" },
  { topic: "team", q: "Did my existing team members' access change with the new features?",
    a: "Everyone kept what they had and also got Leads, Projects, Invoices, Document pending, EMI calculator and Business Insights. Managers and Viewers see everyone's work, and Sales their own. Site staff still see the projects given to them. You can change any of it in Team Members.",
    k: "existing old staff update before lost" },
  { topic: "team", q: "How does a new team member get their password?",
    a: "When you add them, a box shows their mobile and a one-time password. Press \"Email\" or \"WhatsApp\" to send it before you press \"Done\", as the password shows once. They log in with it and the portal asks them to set their own password. If the email doesn't arrive, press \"Reset password\" on their row for a new one and send it on WhatsApp.",
    k: "email login details password share did not receive nahi aaya set staff" },
  { topic: "team", q: "A staff member left the company. What should I do?",
    a: "Press \"Switch off\" on their row to stop their access at once, and \"Switch on\" to bring it back. To hand their leads to someone else, choose \"All\" on the Dashboard, click their row in \"Lead owners\" and change the \"Lead owner\" on each lead. Do this before you press \"Delete\", which removes the login for good. Their leads, quotations, projects, loans and insurance stay with the company.",
    k: "remove deactivate disable temporarily leave resign delete team member switch" },
  { topic: "team", q: "My staff member forgot their password. How do I reset it?",
    a: "A CEO goes to My Account → Team Members, presses \"Reset password\" on their row and shares the new one-time password. A Manager does the same for Sales, Viewers and Site staff whose features and whose work are within the Manager's own; a CEO resets it for everyone else.",
    k: "access error don't have manager" },
  { topic: "team", q: "Who gets the daily follow-up email?",
    a: "Every morning at 9, each team member with the Leads feature and an email saved in Team Members gets their own leads, other than Won and Lost, whose follow-up is due that day or earlier. The leads with no team owner go to the Primary contact's email.",
    k: "email reminder morning follow up mail daily" },
  { topic: "team", q: "Where are \"Settings\" and Team Members?",
    a: "\"Settings\" in the logo menu, and My Account → Business Profile and Team Members, are for CEOs and Managers. Ask your CEO for a change there, or to make you a Manager.",
    k: "tab menu profile log logout account" },
  { topic: "team", q: "Who can add leads, quotations and projects?",
    a: "CEOs, and Managers and Sales with that feature ticked. The buttons are \"+ Add lead\", \"+ New quotation\", \"+ New project\" and \"+ New invoice\". A Viewer opens and reads. To let someone add, a CEO or Manager makes them Sales in Team Members and ticks the feature.",
    k: "button accountant create" },
  { topic: "team", q: "Which role should I give our accountant or CA?",
    a: "Make them a Viewer with \"Everyone's work\" and tick only Invoices, plus Projects if they should see project payments. A Viewer opens and reads, and downloads invoice PDFs. Choose Sales instead if they should also issue invoices.",
    k: "ca accounts finance invoices only check" },
  { topic: "team", q: "How should I set up my team?",
    a: "Add each person with \"Add user\" in My Account → Team Members. Sales people: Sales, \"Only their own work\", with Leads, Quotations and Loans ticked. Installer: Site staff, then give them projects from each project's \"Site staff\" dropdown. Accounts person: Viewer with \"Everyone's work\" and Invoices and Projects ticked, or Sales to issue invoices. Someone who runs the team: Manager with \"Everyone's work\".",
    k: "best setup structure sales people installer accounts person roles example" },
  { topic: "team", q: "What does \"Select all\" do?",
    a: "\"Select all\" ticks every feature in the list, and pressing it again clears them. A dash in it means only some are ticked. The ticks are saved for that person, and a feature added later shows as its own tick under \"Features\".",
    k: "dash half tick box new feature later automatically future" },
  { topic: "team", q: "Why are the Dashboard figures different on each login?",
    a: "Each person's Dashboard and Business Insights count only the work they see. Someone on \"Only their own work\" sees the totals of their own work. Choose \"Everyone's work\" for them in Team Members to show the company's totals.",
    k: "total project value count mismatch" },
  { topic: "team", q: "What does \"Not assigned\" mean in \"By team member\"?",
    a: "In Business Insights → Lead Conversion → \"By team member\", \"Not assigned\" counts the leads with no team member as \"Lead owner\" (the company's own). To give one to someone, a CEO, or a Manager who sees everyone's work, opens the lead, picks the person in \"Lead owner\" and presses Save.",
    k: "chart graph insights conversion unassigned" },
  { topic: "team", q: "It says \"Enter a 10-digit mobile number\".",
    a: "Clear the \"Mobile\" box and type just the 10 digits, without +91 or 0, for example 9876543210. A mobile number starts with 6, 7, 8 or 9.",
    k: "91 typed country code zero valid" },
  { topic: "team", q: "How do I change my staff's mobile number?",
    a: "A CEO or Manager presses \"Edit\" on their row in My Account → Team Members, types the new \"Mobile\" and presses Save. They then log in with the new number. The name and email change the same way.",
    k: "badal new update edit email name" },
  { topic: "team", q: "If I delete someone's login, are their leads and quotations also deleted?",
    a: "Their leads, quotations, projects, loans, insurance and invoices all stay with the company. Their leads then count as the company's, so give them to someone else with \"Lead owner\" before you press \"Delete\".",
    k: "lost data remove staff" },
  { topic: "team", q: "Our only CEO is leaving the company. What do we do?",
    a: "The company's own login is always a CEO. Log in with it, make another person CEO in Team Members and press \"Switch off\" on the leaver's row. To change the company login's mobile or email, press \"Message the Capital Craft team\".",
    k: "left resign owner director" },

  // Plan & billing
  { topic: "plan", q: "Is there a free trial?",
    a: "Yes. The Ultra plan comes with a 30-day free trial with every feature open. Your company is already on Ultra: My Account → Subscription & Billing shows \"Current plan\". For your trial dates, press \"Message the Capital Craft team\".",
    k: "free trial days ultra kitne din start date dates begin" },
  { topic: "plan", q: "What does the Ultra plan cost and what does it include?",
    a: "₹2,499 a month billed monthly, or ₹1,999 a month billed annually (you save ₹6,000 a year). It includes Unlimited Team Members, Business Profile & Dashboard, Lead Management, Quotation Builder, Project Management, Solar EMI Calculator, Loan & Insurance Services, Custom Quotation Templates, Invoice Management, WhatsApp Integration, Generate Quotations from Electricity Bills, Connected Business Workflow, Business Analytics and Priority Partner Support. Your company is on Ultra now: the card shows \"Current plan\".",
    k: "price cost plan subscription billing pay monthly annually charges" },
  { topic: "plan", q: "What happens after the free trial?",
    a: "Nothing is charged in the portal and no card is needed. For anything about your plan after the trial, press \"Message the Capital Craft team\" and the team will guide you.",
    k: "after trial ends card money deducted automatically pro" },
  { topic: "plan", q: "How do I pay for the Ultra plan?",
    a: "Your company is on Ultra now with every feature open: My Account → Subscription & Billing shows \"Current plan\", and nothing is charged in the portal. For payment, GST, annual billing or an invoice for your plan, press \"Message the Capital Craft team\" and the team will help you.",
    k: "upgrade request gst extra tax invoice receipt annual annually yearly monthly switch subscription" },
];


// ── The question bar: the answers that best match what the EPC typed ─────────
// Words, not exact phrases: small words dropped, plurals and -ing/-ed trimmed, a
// few same-meaning words joined (quote → quotation), and a word matches the start
// of a longer one (invoice ↔ invoices). A word in the question counts 3, in its extra
// words (k) 2, in the answer 1; the best answers first. On this page only: no requests.
export type HelpHit = { q: string; a: string; where?: string };

const STOP = new Set(("a an the i we my our me you your it its is are was were be been am do does did can could will would should " +
  "shall may might must have has had to of in on at by for from with and or not no yes how what why when where which who this that " +
  "these those there here so if then than as about into out up any all some get got please kindly sir ji hai hain ka ki ke ko se " +
  "me mein kya kaise kyu kyun nahi na karna kare karu karein kar").split(" "));
const SAME: Record<string, string> = { quote: "quotation", pwd: "password", passcode: "password", installer: "staff", pay: "payment", paid: "payment" };

const stem = (w: string): string => {
  let s = SAME[w] ?? w;
  if (s.length > 5 && s.endsWith("ing")) s = s.slice(0, -3);
  else if (s.length > 4 && s.endsWith("ed")) s = s.slice(0, -2);
  else if (s.length > 3 && s.endsWith("s") && !s.endsWith("ss")) s = s.slice(0, -1);
  return SAME[s] ?? s;
};
const words = (text: string): string[] =>
  text.toLowerCase().replace(/[^a-z0-9]+/g, " ").split(" ")
    .filter((w) => (w.length > 1 || w === "k") && !STOP.has(w)).map(stem); // "k" as in K No.; not the s / t of CEO's, can't
const hits = (term: string, list: string[]) =>
  list.some((t) => t === term || (term.length >= 4 && t.length >= 4 && (t.startsWith(term) || term.startsWith(t))));

const TOPIC_LABEL = Object.fromEntries(HELP_TOPICS.map((t) => [t.key, t.label])) as Record<HelpTopic, string>;
const ENTRIES = [
  ...HELP_FAQS.map((f) => ({ hit: { q: f.q, a: f.a } as HelpHit, head: words(f.q), keys: words(f.k ?? ""), body: words(`${f.a} ${TOPIC_LABEL[f.topic]}`) })),
  ...HELP_FEATURES.map((f) => ({ hit: { q: f.title, a: f.text, where: f.where } as HelpHit, head: words(f.title), keys: words(f.k ?? ""), body: words(`${f.text} ${f.where}`) })),
];

/** The answers for a typed question, best first (none for an empty one). */
export function searchHelp(question: string, limit = 6): HelpHit[] {
  const terms = Array.from(new Set(words(question)));
  if (!terms.length) return [];
  const scored = ENTRIES.map((e) => ({ e, s: terms.reduce((n, t) => n + (hits(t, e.head) ? 3 : hits(t, e.keys) ? 2 : hits(t, e.body) ? 1 : 0), 0),
    // equal scores: the one whose title the question covers most comes first
    c: e.head.filter((w) => terms.some((t) => hits(t, [w]))).length / Math.max(1, e.head.length) }))
    .filter((x) => x.s > 0).sort((a, b) => b.s - a.s || b.c - a.c);
  const floor = Math.max(1, Math.ceil((scored[0]?.s ?? 0) / 3)); // leave out the far weaker ones
  return scored.filter((x) => x.s >= floor).slice(0, limit).map((x) => x.e.hit);
}
