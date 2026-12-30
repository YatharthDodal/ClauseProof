// Synthetic agreements for demonstration. A hosted server lets Gemini read only these.
(function (root) {
  const isNode = typeof module !== "undefined" && module.exports;
  const Config = isNode ? require("./config.js") : root.ClauseConfig;
  const samples = [
    { id: "standard", name: "Standard example", file: "Birch services agreement.txt", text: Config.demo },
    {
      id: "unusual", name: "Unusual wording", file: "Harbor analytics order.txt", text: `ANALYTICS SUBSCRIPTION AGREEMENT

This agreement is between Harbor Metrics ("Supplier") and Alder Retail ("Buyer").

1. Service
Supplier will provide the reporting dashboard described in the order form.

2. Fees
2.1 Buyer must settle each undisputed invoice a fortnight after receipt. Overdue sums carry interest at 1% per month.
2.2 Buyer must raise any billing query within a fortnight of receiving the invoice.

3. Term
3.1 The subscription will continue for another year unless we receive your opt-out letter a fortnight before the anniversary. Declining an extension will cost one month's subscription.
3.2 Either party may terminate this agreement for convenience by giving 30 days' prior written notice.

4. Liability
Each party's total liability shall not exceed the fees paid in the twelve months before the claim.

5. Data
All data processed for Buyer remains the property of Buyer.`
    },
    {
      id: "deal", name: "Net 30, agreed 45", file: "Linden support terms.txt", days: "45", text: `SUPPORT TERMS

These terms are between Linden Support ("Supplier") and Alder Retail ("Buyer").

1. Payment
Buyer shall pay each invoice within 30 days of receipt. Late amounts carry interest at 1% per month.

2. Termination
Either party may terminate for convenience by giving 30 days' prior written notice.

3. Renewal
This agreement renews automatically for 12 months unless either party gives 30 days' notice before the term ends. Either party may decline renewal without penalty.

4. Liability
Each party's total liability shall not exceed the fees paid in the twelve months before the claim.

5. Indemnity
Each party shall indemnify the other against third-party claims arising from its breach.

6. Data
All data processed for Buyer remains the property of Buyer.

7. Law
The laws of Buyer's home jurisdiction govern this agreement.`
    }
  ];
  if (isNode) module.exports = { samples };
  else root.ClauseSamples = { samples };
})(globalThis);
