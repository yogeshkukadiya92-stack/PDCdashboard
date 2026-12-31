# Connect PDC to Zoho Books

The integration uses Zoho Books with INR customers. In PDC, open **Payment & Finance → Installments** and select the client. **Create Zoho estimate** uses the full service amount. **Create Zoho invoice** next to a payment uses that payment amount. PDC creates a draft and displays its number and status. Use **Download PDF** beside a linked invoice to save the Zoho Books PDF from PDC. Customer email and payment receipt posting are separate actions in Zoho.

Review the invoice draft before clicking **Finalize invoice**. The button is available for online payments or cash payments with a recorded deposit. Finalization marks the invoice as **Sent** in Zoho Books without sending an email. Cash payments awaiting deposit can remain as drafts.

## Set up the organization

1. Identify the Zoho Books organization ID and its data center. Use the organization that will issue the PDC documents.
2. Select the existing Zoho Books service item to use for PDC billing and copy its item ID. Confirm its configured taxes and item details with the accounts team. PDC sends the displayed INR amount as tax-inclusive.
3. In the [Zoho API Console](https://api-console.zoho.in/), create a Self Client for the India data center. For an account in another data center, use its matching console. Generate an authorization code with these scopes and exchange it for a refresh token using the [Zoho Books OAuth instructions](https://www.zoho.com/books/api/v3/oauth/).

```text
ZohoBooks.contacts.READ,ZohoBooks.contacts.CREATE,ZohoBooks.invoices.READ,ZohoBooks.invoices.CREATE,ZohoBooks.estimates.READ,ZohoBooks.estimates.CREATE
```

4. Save the following values in the PDC server's deployment environment, then restart or redeploy the service. Keep the client secret and refresh token in the deployment's secret settings.

| Environment variable | Value |
| --- | --- |
| `ZOHO_REGION` | `in` for India. Other supported values are `us`, `eu`, `au`, `jp`, `ca` and `sa`. |
| `ZOHO_ORGANIZATION_ID` | Zoho Books organization ID |
| `ZOHO_SERVICE_ITEMS` | JSON object mapping PDC nutritionist names to existing Zoho Books item IDs |
| `ZOHO_SERVICE_ITEM_ID` | Optional default Zoho Books item ID for unmapped nutritionists |
| `ZOHO_CLIENT_ID` | OAuth client ID |
| `ZOHO_CLIENT_SECRET` | OAuth client secret |
| `ZOHO_REFRESH_TOKEN` | OAuth refresh token for the above scopes |

5. Use an approved client entry to create a draft. In Zoho Books, check the organization, customer, item, tax, currency and grand total against the PDC preview.

If a request times out, click **Check Zoho invoice** or **Check Zoho estimate**. PDC looks up its original reference in Zoho Books. If the result remains uncertain, look up the reference shown in the error with the Zoho administrator before making a separate draft. Keep the PDC SQLite database volume in the deployment backup to retain the local document links.
