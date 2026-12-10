// The words of My Account → Help & Support (HelpSupport.tsx): what the Partner
// Portal does, and the questions EPCs ask most. Answers follow the portal as built
// (the team guide, 07/12/2026); keep them in step when a feature changes.

import type { ICON, GROUP_ICON } from "@/components/partner/PartnerShell";

export type HelpIcon = keyof typeof ICON | `group.${keyof typeof GROUP_ICON}`;
export type HelpFeature = { icon: HelpIcon; title: string; text: string; where: string };

export const HELP_FEATURES: HelpFeature[] = [
  { icon: "home", title: "Dashboard", where: "Dashboard → Dashboard",
    text: "Your business on one page: loans, projects, payments due, today's follow-ups and anything that needs your attention." },
  { icon: "leads", title: "Leads", where: "My Business → Leads",
    text: "Add every enquiry, set a follow-up date and move each lead from New to Won. A red count reminds you of follow-ups due." },
  { icon: "quotation", title: "Quotations", where: "My Business → Quotation",
    text: "Make a quotation in minutes with GST, subsidy, savings and EMI worked out. Start from a photo of the electricity bill, download the PDF or send a link the customer can accept online." },
  { icon: "projects", title: "Projects", where: "My Business → Project",
    text: "Follow each installation stage by stage, add site photos and documents, record payments and give jobs to your site staff." },
  { icon: "invoices", title: "Invoices", where: "My Business → Invoice",
    text: "Issue GST invoices with your logo, stamp and bank details, and download them as PDF." },
  { icon: "loans", title: "Solar loans", where: "Loan → Loan Applications",
    text: "Apply for your customer's solar loan through a simple chat, upload the documents and follow the case on Loan Case Tracking until it is disbursed." },
  { icon: "insurance", title: "Insurance", where: "Insurance",
    text: "Apply for solar plant insurance for your customers and renew each policy before it ends." },
  { icon: "emi", title: "EMI calculator", where: "Dashboard → EMI calculator",
    text: "Show a customer the monthly EMI and subsidy for their system before they decide." },
  { icon: "group.insights", title: "Business Insights", where: "Dashboard → Lead Conversion and the other insights",
    text: "Lead, quotation, project and loan figures with monthly charts, plus Excel reports you can download." },
  { icon: "documents", title: "Document pending", where: "Loan → Document pending",
    text: "Messages and document requests from the Capital Craft team. The red count shows what is waiting for you." },
  { icon: "group.account", title: "Team members", where: "My Account → Team Members",
    text: "Give each staff member their own login with the right role: Manager, Sales, Site staff or Viewer." },
  { icon: "settings", title: "Business profile", where: "My Account → Business Profile",
    text: "Your company details, logo, signature, stamp, invoice prefix and UPI ID, used on every quotation and invoice." },
];

export type HelpTopic = "login" | "sales" | "projects" | "loans" | "team";
export const HELP_TOPICS: { key: HelpTopic | "all"; label: string }[] = [
  { key: "all", label: "All" },
  { key: "login", label: "Login & account" },
  { key: "sales", label: "Leads & quotations" },
  { key: "projects", label: "Projects & invoices" },
  { key: "loans", label: "Loans & insurance" },
  { key: "team", label: "Team members" },
];

export type HelpFaq = { topic: HelpTopic; q: string; a: string };
export const HELP_FAQS: HelpFaq[] = [
  // Login & account
  { topic: "login", q: "How do I send the Capital Craft team a screenshot of a problem?",
    a: "Press \"Message the Capital Craft team\" on this page, describe what happened and attach up to 4 pictures. You can also paste a screenshot straight into the message box." },
  { topic: "login", q: "I'm not getting an OTP to log in.",
    a: "The Partner Portal doesn't send an OTP to log in. Enter your registered mobile number and tap Login. If a Password box appears, type your password." },
  { topic: "login", q: "It's asking for a password and I don't have one.",
    a: "The Capital Craft team sets your first password and emails it to you. The first time you log in with it, the portal asks you to set your own." },
  { topic: "login", q: "Why was I logged out?",
    a: "A login ends after 12 hours, or after 1 hour with no activity. Just log in again. If you're a team member and still can't get in, ask your Owner or Manager to check that your login is switched on." },
  { topic: "login", q: "Can I change my GSTIN, PAN or bank account?",
    a: "Not from the portal. Capital Craft verified these details when you joined, so they are read-only. Send us a message from this page and the team will update them for you." },

  // Leads & quotations
  { topic: "sales", q: "Is the customer's mobile number compulsory on a lead?",
    a: "No, only the name is. Without a mobile number the WhatsApp button won't show on that lead." },
  { topic: "sales", q: "It says the customer already applied for a loan through another partner. Who is it?",
    a: "For privacy the portal only tells you that an application exists, never who made it. You can still save the lead." },
  { topic: "sales", q: "Why is there no subsidy on my quotation?",
    a: "Subsidy shows only on a Residential quotation with DCR modules for an On-grid or Hybrid system. Check Kind, Solar modules (DCR) and System type." },
  { topic: "sales", q: "Why is GST 8.9% and not 5% or 18%?",
    a: "A solar plant is taxed 70% at 5% and 30% at 18%, which works out to 8.9% overall. To tax each item at its own rate, switch the bill of material to \"Per item\"." },
  { topic: "sales", q: "Our logo is not on the quotation PDF.",
    a: "The PDF uses the branding saved in My Account → Business Profile → Branding. Upload your logo there and download the PDF again." },
  { topic: "sales", q: "I sent the quotation on WhatsApp but it still says Draft.",
    a: "Sharing doesn't change the status by itself. Set it to Sent from the Status dropdown." },
  { topic: "sales", q: "Does the customer need an OTP to accept the proposal link?",
    a: "No. They open the link, type their full name and tap \"Accept proposal\"." },
  { topic: "sales", q: "How do I make an invoice from a quotation?",
    a: "Set the quotation's status to Approved. An Invoice button then appears on it." },
  { topic: "sales", q: "We uploaded our own quotation sample. When will our custom template be ready?",
    a: "The Capital Craft team builds it for you by hand. The tile shows \"We're making your custom template\" until then, and a banner appears on the Quotations page once it's ready." },

  // Projects & invoices
  { topic: "projects", q: "The customer paid, but Balance due didn't go down.",
    a: "Check that the payment was added as \"From customer\". Money marked \"From lender\" counts against the lender's share." },
  { topic: "projects", q: "How do I give a project to my installer?",
    a: "Add the installer as a team member with the Site staff role. Then an Owner or Manager opens the project, picks them in the \"Site staff\" dropdown and saves." },
  { topic: "projects", q: "We entered the wrong amount on an invoice.",
    a: "An Owner or Manager presses \"Cancel\" on it and gives a reason. Then press \"Re-issue\", fix the amount and issue it. The corrected invoice gets a new number." },
  { topic: "projects", q: "Our logo, stamp or bank details are missing on the invoice.",
    a: "They come from My Account → Business Profile. Add them there and download the PDF again. It is rebuilt every time." },

  // Loans & insurance
  { topic: "loans", q: "\"Apply for loan\" says Profile Under Review. Why?",
    a: "Your profile hasn't been approved by a lender yet. You can apply as soon as it is. Insurance is open to you already." },
  { topic: "loans", q: "The customer doesn't have one of the documents. Can we still apply?",
    a: "Yes, for most rows. Tick \"Don't have it\" and continue. The Aadhaar is always needed, and the PAN is needed for the bill owner. The Capital Craft team may ask for a missing document later." },
  { topic: "loans", q: "I closed the browser halfway through a loan application. Do I start again?",
    a: "No. Press \"Apply for loan\" again in the same browser with the same login and the chat continues where you stopped. A different phone or browser won't have it." },
  { topic: "loans", q: "What interest rate will the customer get?",
    a: "The lender confirms the rate after reviewing the case. Until then the portal shows an estimated EMI for each tenure from 1 to 5 years." },
  { topic: "loans", q: "My file shows \"Under review\" for a long time. Is it stuck?",
    a: "\"Under review\" covers every step on the Capital Craft team's side before the lender decides. Open the file to see its timeline, or check Document pending for a message from the team." },
  { topic: "loans", q: "How will I know the Capital Craft team needs something from me?",
    a: "Check Loan → Document pending. The red count in the sidebar and the red dot next to a loan show what is waiting for you." },
  { topic: "loans", q: "My loan was rejected. How do I re-submit?",
    a: "Read the reason in the loan's timeline. Once the Capital Craft team opens the file for changes and sends you a message, a \"Re-submit\" button appears." },
  { topic: "loans", q: "When do we get the 2nd tranche?",
    a: "Upload the 5 completion documents and press \"Send to Capital Craft\". The 2nd tranche moves ahead once the team has reviewed them." },
  { topic: "loans", q: "How do I renew an insurance policy?",
    a: "Press \"Renew\" on the policy, or on the Insurance due card on the Dashboard. It starts a new insurance application in the chat." },

  // Team members
  { topic: "team", q: "Can my staff log in with my number?",
    a: "No. Each team member gets their own login (mobile number and password) under My Account → Team Members." },
  { topic: "team", q: "A staff member left the company. What should I do?",
    a: "Press \"Switch off\" on their row to stop their access at once, or \"Delete\" to remove the login for good." },
  { topic: "team", q: "My staff member forgot their password.",
    a: "The Owner or a Manager presses \"Reset password\" on their row and shares the new one-time password. There is no \"forgot password\" link on the login page." },
];
