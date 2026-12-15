# Bebantu 2.0 — initial architecture decisions

## Application shape

Start as a modular monolith: one API deployment and one relational database, with module boundaries in code and schema. Avoid microservices until measured scaling or operational requirements justify them.

## Product principles

1. A Bebantu account is the single identity across community, business, commerce and travel.
2. A business can have multiple physical locations.
3. A product is owned by its original business; reseller listings reference that product and do not duplicate inventory.
4. Orders snapshot product title, base price, customer price, currency and allocation values so later price changes cannot rewrite historical orders.
5. Original sellers fulfil directly to customers. Resellers do not take possession of inventory or parcels.
6. Fulfilment supports store pickup, courier delivery, pickup points and seller-arranged delivery.
7. Shipping and tax are tracked separately from product price and platform commission.
8. Payment provider events must be verified and idempotent before an order is marked paid.
9. Community conversations require recipient acceptance before chat messages are allowed.
10. Existing WordPress remains operational until migration reconciliation and acceptance testing are complete.

## Reseller allocation rule to encode and test

For each paid product line, commission is 10% of the actual discounted customer-paid product amount, excluding shipping and tax. Where the reseller retail price is above the original seller's base price, the seller receives the base price and the reseller receives the remaining amount after commission. Where the retail price equals the base price, the seller receives the product amount less commission and the reseller receives zero. Refunds must reverse the corresponding allocations proportionally. These rules must be represented in server-side transaction logic and immutable ledger entries, never calculated only in the browser.

## Security baseline

- Password hashing: Argon2id.
- Sessions: high-entropy opaque tokens; store only SHA-256 hashes; HTTP-only cookies.
- Validate request bodies at API boundaries.
- Same-origin protection for browser state-changing requests.
- Rate-limit authentication and public write endpoints.
- Use least-privilege authorization checks on every business, order, message and media resource.
- Store secrets outside the repository.
- Keep an auditable event trail for payment, order, inventory, refund and payout transitions.

## Not yet decided / must be researched before production

- Production hosting and object storage provider.
- Email delivery and account verification provider.
- Currency conversion and FX source / rounding policy.
- Tax calculation and seller tax responsibility by jurisdiction.
- Payment provider account model, marketplace payouts and compliance obligations.
- Zambia courier partners and their actual API/contract availability.
- Flight supplier commercial terms and ticketing/payment timing.


## Checkout implementation status (December 2026)

The current source implements the first Lenco mobile-money collection path, signed webhook verification, payment status re-query, transactional inventory reservations, order/seller-order creation, order item price/allocation snapshots, pending ledger allocations and store-pickup fulfilment. The documented 10% commission allocation is applied server-side.

Shipping rates, tax jurisdiction rules, currency conversion, refund execution, chargebacks, marketplace split settlements, withdrawals, production hosting and operational audit/monitoring still require separate implementation and acceptance testing. Store pickup is the only fulfilment method enabled in customer checkout until delivery prices and operational partners are configured.
