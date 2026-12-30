// Inert data only: synthetic agreement, playbook and synthetic training sentences.
// Contains no real contract, test expectation or credential.
(function (root) {
  const config = {
    policy: {
  "version": "demo-1",
  "rules": [
    {
      "id": "CAP",
      "op": "le",
      "limit": 12,
      "unit": "months",
      "summary": "Cap at most twelve months of fees paid. Verify the protected party.",
      "owner": "Legal",
      "draft": null
    },
    {
      "id": "TERM",
      "op": "ge",
      "limit": 30,
      "unit": "days",
      "summary": "Require at least thirty days of written notice for convenience termination.",
      "owner": "Procurement",
      "draft": "Either party may terminate for convenience by giving the other party at least 30 days’ prior written notice."
    },
    {
      "id": "RENEW",
      "op": "ge",
      "limit": 30,
      "unit": "days",
      "summary": "Require at least thirty days to decline automatic renewal and a penalty-free exit.",
      "owner": "Procurement",
      "draft": "Either party may prevent automatic renewal without penalty by giving the other party written notice at least 30 days before the current term ends."
    },
    {
      "id": "DATA",
      "op": "owner",
      "limit": null,
      "unit": null,
      "summary": "Processed data belongs to the buyer or its applicable customer.",
      "owner": "Legal",
      "draft": "As between the parties, all data processed under this Agreement remains the property of Customer or its applicable customer. Vendor may use that data solely to perform the services for Customer."
    },
    {
      "id": "INDEM",
      "op": "mutual",
      "limit": null,
      "unit": null,
      "summary": "Both parties must provide reciprocal indemnity.",
      "owner": "Legal",
      "draft": "Each party shall indemnify and defend the other against third-party claims to the extent arising from the indemnifying party’s breach of this Agreement."
    },
    {
      "id": "PAY",
      "op": "ge",
      "limit": 30,
      "unit": "days",
      "summary": "Escalate payment periods below thirty days.",
      "owner": "Finance",
      "draft": "Customer shall pay all invoiced amounts within 30 days of receipt."
    },
    {
      "id": "LAW",
      "op": "venue",
      "limit": null,
      "unit": null,
      "summary": "Require a mutually neutral or buyer-favorable forum. Do not default to the vendor’s home.",
      "owner": "Legal",
      "draft": "The parties shall agree in writing on a mutually neutral governing law and forum before execution. Neither party’s home jurisdiction applies by default."
    }
  ]
},
    examples: [
  {
    "label": "CAP",
    "text": "Total liability is capped at fees paid in the previous year"
  },
  {
    "label": "CAP",
    "text": "Liability under this agreement shall not exceed the prior six months of fees"
  },
  {
    "label": "CAP",
    "text": "The aggregate exposure is limited to charges paid before the claim"
  },
  {
    "label": "CAP",
    "text": "Neither party is liable for consequential damages"
  },
  {
    "label": "CAP",
    "text": "Damages are limited to amounts paid by the buyer"
  },
  {
    "label": "CAP",
    "text": "The supplier accepts unlimited liability"
  },
  {
    "label": "TERM",
    "text": "Either party may terminate for convenience on written notice"
  },
  {
    "label": "TERM",
    "text": "Termination without cause requires prior notification"
  },
  {
    "label": "TERM",
    "text": "The buyer may end this agreement without cause by notifying the seller"
  },
  {
    "label": "TERM",
    "text": "A party can terminate at will after providing notice"
  },
  {
    "label": "TERM",
    "text": "Termination for convenience is permitted on advance written notice"
  },
  {
    "label": "TERM",
    "text": "Either side can end services for any reason"
  },
  {
    "label": "RENEW",
    "text": "The agreement renews automatically unless either party gives notice"
  },
  {
    "label": "RENEW",
    "text": "Notice of non-renewal is due prior to the end of the current term"
  },
  {
    "label": "RENEW",
    "text": "An automatic extension can be stopped without penalty"
  },
  {
    "label": "RENEW",
    "text": "The term rolls over unless cancelled before expiry"
  },
  {
    "label": "RENEW",
    "text": "Automatically renewing terms require written notice to opt out"
  },
  {
    "label": "RENEW",
    "text": "A cancellation penalty applies to automatic renewal"
  },
  {
    "label": "PAY",
    "text": "Customer must settle invoices within days of receipt"
  },
  {
    "label": "PAY",
    "text": "The client shall pay invoiced amounts after receipt"
  },
  {
    "label": "PAY",
    "text": "Payment terms are net days from invoice date"
  },
  {
    "label": "PAY",
    "text": "All invoices are due and payable after delivery"
  },
  {
    "label": "PAY",
    "text": "Payment for services is due within a month"
  },
  {
    "label": "PAY",
    "text": "Outstanding balances must be paid upon receipt of invoice"
  },
  {
    "label": "INDEM",
    "text": "Each party shall indemnify and defend the other"
  },
  {
    "label": "INDEM",
    "text": "Vendor has no duty to indemnify Customer"
  },
  {
    "label": "INDEM",
    "text": "Customer must hold supplier harmless against all claims"
  },
  {
    "label": "INDEM",
    "text": "Indemnification obligations apply only to the buyer"
  },
  {
    "label": "INDEM",
    "text": "Both parties provide mutual indemnification"
  },
  {
    "label": "INDEM",
    "text": "The purchaser shall defend the provider against third party claims"
  },
  {
    "label": "DATA",
    "text": "All processed data remains the property of the customer"
  },
  {
    "label": "DATA",
    "text": "The provider owns client data and all derivative works"
  },
  {
    "label": "DATA",
    "text": "Vendor may use such data for product improvement"
  },
  {
    "label": "DATA",
    "text": "Data generated by the platform shall be owned by purchaser"
  },
  {
    "label": "DATA",
    "text": "All rights to processed information belong to the buyer"
  },
  {
    "label": "DATA",
    "text": "Ownership of customer records stays with the customer"
  },
  {
    "label": "LAW",
    "text": "The law of the jurisdiction where supplier is headquartered applies"
  },
  {
    "label": "LAW",
    "text": "The parties consent to exclusive jurisdiction of local courts"
  },
  {
    "label": "LAW",
    "text": "This contract is governed by the laws of a neutral state"
  },
  {
    "label": "LAW",
    "text": "Venue is the place of the vendor headquarters"
  },
  {
    "label": "LAW",
    "text": "Governing law is to be decided by mutual agreement"
  },
  {
    "label": "LAW",
    "text": "Courts at the seller registered office have exclusive authority"
  },
  {
    "label": "OTHER",
    "text": "Each side shall keep information confidential"
  },
  {
    "label": "OTHER",
    "text": "This is the entire agreement between the parties"
  },
  {
    "label": "OTHER",
    "text": "This document supersedes all prior understandings"
  },
  {
    "label": "OTHER",
    "text": "Each party must exercise reasonable care to protect confidential information"
  },
  {
    "label": "OTHER",
    "text": "Supplier will provide maintenance and support"
  },
  {
    "label": "OTHER",
    "text": "All notices shall be sent by courier"
  }
],
    demo: "SERVICES AGREEMENT\nBirch Systems (\"Vendor\") and Orchard Labs (\"Customer\") enter this agreement.\n1. Duration. The initial term is 12 months. The agreement automatically renews annually unless either party gives written notice of non-renewal at least 14 days before renewal. Either party may terminate for convenience on 21 days' written notice.\n2. Billing. Customer shall pay invoices within 20 days of receipt. Interest on overdue amounts is 1% monthly.\n3. Exposure. Vendor's total liability shall not exceed fees paid by Customer in the six (6) months preceding the claim. Vendor excludes consequential damages.\n4. Defense. Customer shall indemnify Vendor against third-party claims. Vendor has no indemnification obligations to Customer.\n5. Information. All data processed under this agreement shall be owned by Vendor. Vendor may use such data to improve its products.\n6. Applicable law. The laws of the jurisdiction of Vendor's headquarters govern this agreement. Courts there have exclusive jurisdiction.\n7. Confidentiality. Each party shall protect confidential information with care.\n8. General. This agreement supersedes prior discussions."
  };
  if (typeof module !== "undefined" && module.exports) module.exports = config;
  else root.ClauseConfig = config;
})(globalThis);
