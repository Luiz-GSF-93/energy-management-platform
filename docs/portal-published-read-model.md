# Published results in the client Portal

The Portal is a reader of approved publications. Upload interpretation, tariff
calculation, supplier reconciliation and approval do not run in the browser.

The backend stores immutable unit facts when a closing version is created and
when it is published (`portal_closing_unit_facts`), including the historical unit
context used by the approved calculation. Published estimates are separately
bound to the closing hash (`portal_closing_estimate_facts`). Neither table is
directly readable by anonymous, authenticated or service API roles.

Migration 20261387 improves the private publication reader shared by financial,
price and planning endpoints. It first restricts the database query to the
authenticated organization, customer and period. A materialized intermediate
relation projects authorized units once per publication, instead of evaluating
the same security-barrier projection for the count, joins, source comparisons
and returned object separately. This is a request-local SQL read model; it is
not a shared browser cache or a replacement financial calculation.

The original period, license, current membership, permission and customer
checks are kept unchanged, including authorization locks. The additional
context check rejects a missing or mismatched organization, actor, role or
customer. Latest approval and withdrawal events are still read live. A source
hash mismatch, revoked approval or removed customer is not hidden by a cache.
Unit amounts remain those saved in the publication; the authorized subset is
summed with the existing projection helper. The public reader, its grants and
the source-revision guard are unchanged. No closing is approved or republished.

This behavior is generic: no organization name, customer identifier, installation
number, price or private document is embedded in the migration or its tests.
Existing period and scope bounds remain in force.

## Verification and rollout

Run the isolated SQL tests in `portal-publication-read-model.test.mjs`, the
estimate and ACL runtime tests and the prepared-facts test. Before applying to
production, rehearse in a transaction and roll it back. Compare the complete
reader output with the original for all authorized customers, not only row
counts. Check financial hashes, unit subsets, withdrawal behavior and grants.
Measure the full financial reader before and after, then verify the authenticated
Portal and its automatic publication refresh. Do not report a guaranteed latency
from one sample. Store real customer measurements outside the public repository.

The EVA worker has its own process entry point and no public HTTP listener.
That separation does not imply a separate PostgreSQL database or dedicated
database CPU. Read-model optimization reduces the shared database work; worker
pool limits, idle polling and database capacity require independent measurement.
