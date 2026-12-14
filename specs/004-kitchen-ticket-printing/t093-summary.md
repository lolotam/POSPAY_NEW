# T093 browser layout evidence

Headless Chrome, isolated API responses, real application CSS and intercepted print documents. Measurements are CSS pixels. The 44 × 44 minimum applies through 1024 px.

| Screen | Width | Direction | Scroll | Targets | Offenders |
| --- | ---: | --- | --- | --- | --- |
| kds | 390 | rtl | OK | OK (16) | — |
| branches | 390 | rtl | OK | OK (8) | — |
| branch-edit | 390 | rtl | OK | OK (22) | — |
| pos | 390 | rtl | OK | OK (4) | — |
| ticket | 390 | rtl | OK | OK (0) | — |
| void | 390 | rtl | OK | OK (0) | — |
| pos-full | 390 | rtl | OK | OK (23) | — |
| orders | 390 | rtl | OK | OK (4) | — |
| copy | 390 | rtl | OK | OK (0) | — |
| receipt | 390 | rtl | OK | OK (0) | — |
| kds | 390 | ltr | OK | OK (16) | — |
| branches | 390 | ltr | OK | OK (8) | — |
| branch-edit | 390 | ltr | OK | OK (22) | — |
| pos | 390 | ltr | OK | OK (4) | — |
| ticket | 390 | ltr | OK | OK (0) | — |
| void | 390 | ltr | OK | OK (0) | — |
| pos-full | 390 | ltr | OK | OK (23) | — |
| orders | 390 | ltr | OK | OK (4) | — |
| copy | 390 | ltr | OK | OK (0) | — |
| receipt | 390 | ltr | OK | OK (0) | — |
| kds | 820 | rtl | OK | OK (16) | — |
| branches | 820 | rtl | OK | OK (8) | — |
| branch-edit | 820 | rtl | OK | OK (22) | — |
| pos | 820 | rtl | OK | OK (4) | — |
| ticket | 820 | rtl | OK | OK (0) | — |
| void | 820 | rtl | OK | OK (0) | — |
| pos-full | 820 | rtl | OK | OK (27) | — |
| orders | 820 | rtl | OK | OK (4) | — |
| copy | 820 | rtl | OK | OK (0) | — |
| receipt | 820 | rtl | OK | OK (0) | — |
| kds | 820 | ltr | OK | OK (16) | — |
| branches | 820 | ltr | OK | OK (8) | — |
| branch-edit | 820 | ltr | OK | OK (22) | — |
| pos | 820 | ltr | OK | OK (4) | — |
| ticket | 820 | ltr | OK | OK (0) | — |
| void | 820 | ltr | OK | OK (0) | — |
| pos-full | 820 | ltr | OK | OK (27) | — |
| orders | 820 | ltr | OK | OK (4) | — |
| copy | 820 | ltr | OK | OK (0) | — |
| receipt | 820 | ltr | OK | OK (0) | — |
| kds | 1024 | rtl | OK | OK (16) | — |
| branches | 1024 | rtl | OK | OK (8) | — |
| branch-edit | 1024 | rtl | OK | OK (22) | — |
| pos | 1024 | rtl | OK | OK (4) | — |
| ticket | 1024 | rtl | OK | OK (0) | — |
| void | 1024 | rtl | OK | OK (0) | — |
| pos-full | 1024 | rtl | OK | OK (27) | — |
| orders | 1024 | rtl | OK | OK (4) | — |
| copy | 1024 | rtl | OK | OK (0) | — |
| receipt | 1024 | rtl | OK | OK (0) | — |
| kds | 1024 | ltr | OK | OK (16) | — |
| branches | 1024 | ltr | OK | OK (8) | — |
| branch-edit | 1024 | ltr | OK | OK (22) | — |
| pos | 1024 | ltr | OK | OK (4) | — |
| ticket | 1024 | ltr | OK | OK (0) | — |
| void | 1024 | ltr | OK | OK (0) | — |
| pos-full | 1024 | ltr | OK | OK (27) | — |
| orders | 1024 | ltr | OK | OK (4) | — |
| copy | 1024 | ltr | OK | OK (0) | — |
| receipt | 1024 | ltr | OK | OK (0) | — |
| kds | 1440 | rtl | OK | Desktop (16) | — |
| branches | 1440 | rtl | OK | Desktop (8) | — |
| branch-edit | 1440 | rtl | OK | Desktop (22) | — |
| pos | 1440 | rtl | OK | Desktop (4) | — |
| ticket | 1440 | rtl | OK | Desktop (0) | — |
| void | 1440 | rtl | OK | Desktop (0) | — |
| pos-full | 1440 | rtl | OK | Desktop (27) | — |
| orders | 1440 | rtl | OK | Desktop (4) | — |
| copy | 1440 | rtl | OK | Desktop (0) | — |
| receipt | 1440 | rtl | OK | Desktop (0) | — |
| kds | 1440 | ltr | OK | Desktop (16) | — |
| branches | 1440 | ltr | OK | Desktop (8) | — |
| branch-edit | 1440 | ltr | OK | Desktop (22) | — |
| pos | 1440 | ltr | OK | Desktop (4) | — |
| ticket | 1440 | ltr | OK | Desktop (0) | — |
| void | 1440 | ltr | OK | Desktop (0) | — |
| pos-full | 1440 | ltr | OK | Desktop (27) | — |
| orders | 1440 | ltr | OK | Desktop (4) | — |
| copy | 1440 | ltr | OK | Desktop (0) | — |
| receipt | 1440 | ltr | OK | Desktop (0) | — |

## Polish

All eight combinations passed in isolated Chrome with mocked APIs at 1100 px viewport height. All 80 page-width checks passed. All 60 measurements through 1024 px had zero undersized controls. Desktop rows report counts only.

The KDS heading comes first. The withdrawal reason wraps on the phone and stays inside the notice in both directions. Search uses the order number. Print controls and paper use public numbers or the translated legacy batch label. The test checks visible text for internal identifiers and exercises a batch lookup.

The original isolated cashier components remain under `pos`. The new `pos-full` rows render the actual `/c/[slug]/pos` page with a running restaurant bill, a shift and a warehouse. On phones the test opens the cart tab. On larger screens it also verifies the product grid. The print action is in the viewport at all eight sizes.

Screenshots are in `test-results/t093/<screen>-<width>-<dir>.png`. Physical printer and iPad checks remain separate.
