# lead-router
One lead system for many landing pages: captures click IDs, stores the lead, forwards it to the right buyer, and reports sales to Everflow.

## Set up (once)
1. `npm install` then `npx wrangler login`
2. `npx wrangler d1 create lead-router` and paste the database ID into `wrangler.jsonc`
3. In `wrangler.jsonc` fill `EF_NID` (your Everflow network ID)
4. In `src/config.js` `origins` is `*` (any site)
5. Add secrets with `npx wrangler secret put NAME`: `WEBVORK_TOKEN`, `POSTBACK_KEY` (any long random text), `ADMIN_KEY`, and `EF_VERIFICATION_TOKEN` if you use one
6. `npm run deploy`
7. Put the router address in the landing site's `lead-config.js`

## Postbacks
In your WebVork profile, paste one link into each postback field. Replace ROUTER and POSTBACK_KEY; leave the parts in {curly brackets} as they are.

| Field | Link |
|---|---|
| Lead Creation | `https://ROUTER/postback/webvork?key=POSTBACK_KEY&status=lead&guid={lead_guid}&lead_id={utm_term}` |
| Confirmation | `https://ROUTER/postback/webvork?key=POSTBACK_KEY&status=confirmed&guid={lead_guid}&lead_id={utm_term}` |
| Rejection | `https://ROUTER/postback/webvork?key=POSTBACK_KEY&status=rejected&guid={lead_guid}&lead_id={utm_term}` |
| Send to trash | `https://ROUTER/postback/webvork?key=POSTBACK_KEY&status=trash&guid={lead_guid}&lead_id={utm_term}` |

## Everflow
Affiliate links should land with `?_ef_transaction_id={transaction_id}` on the page address.
By default only a confirmed order is sent (the offer's main conversion). Change `everflow` in `src/config.js` to also send a lead event.

## Leads
`https://ROUTER/admin/leads.csv` (any username, password = ADMIN_KEY).
State `check` means we can't tell whether the buyer received it: check with them before resending. `rejected_by_api` shows the buyer's reason in `detail`.

## Add a page
Add a block in `src/config.js`, then add the `tracker.js` script to the page and call `LeadRouter.send({name, phone})`.

## Add a buyer
Copy `src/buyers/webvork.js`, change `send` and `readPostback`, and register it in `src/index.js`.

## Test
`npm test` uses a fake buyer and a fake Everflow.
