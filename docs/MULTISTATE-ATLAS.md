# Atlas Auto Parts | FY2025 multi-state sandbox

## Fictional facts

Atlas is one U.S. C corporation headquartered in Florida. It has distributor markets in Arizona, California, Colorado, Georgia, Illinois, New Jersey, Ohio, Pennsylvania, Texas and Washington. Those markets are operating/distribution segments, not separate legal entities. The case assumes activity is in scope for an illustrative comparison. Actual distributor relationships, in-state activities, nexus, taxpayer classification, combined filing, applicable protections and filing obligations would have to be established before calculating a real liability.

The financial books are unchanged at company level: $72M sales, $101.1M each in trial balance debits and credits, $11.4M pretax book income and $11.25M demo federal taxable income at the default adjustments. The prototype allocates the synthetic sales to the following 11 markets:

| State | Role | Share | Attributed receipts |
|---|---|---:|---:|
| FL | Headquarters | 7% | $5,040,000 |
| GA | Distributor market | 15% | $10,800,000 |
| TX | Distributor market | 13% | $9,360,000 |
| IL | Distributor market | 11% | $7,920,000 |
| CA | Distributor market | 10% | $7,200,000 |
| OH | Distributor market | 9% | $6,480,000 |
| NJ | Distributor market | 9% | $6,480,000 |
| CO | Distributor market | 8% | $5,760,000 |
| WA | Distributor market | 7% | $5,040,000 |
| AZ | Distributor market | 6% | $4,320,000 |
| PA | Distributor market | 5% | $3,600,000 |
| **Total** | | **100%** | **$72,000,000** |

## How to test it

1. Open the **Atlas sample**. In **State tax sandbox**, expand **See the 11 state calculations**. The receipts shown should reconcile to the workbook’s separate **State Receipts** tab.
2. Compare the basis behind Florida, Texas, Ohio and Washington. A headline state rate alone cannot produce a defensible calculation. The state rows show the simplified basis, demo formula and official agency link.
3. Change the federal book-to-tax depreciation adjustment from $1.7M to $1.9M. Federal demo taxable income falls by $200,000. The income-based state proxies change with it; the gross-receipts and margin examples keep the same receipts inputs. A change only to the federal demo **rate**, from 21% to hypothetical 23%, changes the federal estimate, not this model’s state bases.
4. An uploaded trial balance is not automatically a state calculation. The sample state scenario is only shown for Atlas or its in-session test copy.

## Expected demo values

| Output | Default adjustments | After the $200,000 extra depreciation deduction |
|---|---:|---:|
| Florida income proxy | $36,875 | $36,175 |
| Texas margin proxy | $42,588 | $42,588 |
| Ohio receipts proxy | $8,700 | $8,700 |
| Washington receipts proxy | $22,680 | $22,680 |
| Sum of the eleven modeled amounts (not tax due) | $604,718 | $595,238 |

These amounts use the fictional rates and allowances visible in the sandbox; they are not computed from the official headline examples in the state reference. In particular, the implementation does **not** implement Florida’s real multi-factor apportionment or Texas’s actual margin formula. The aggregate is a simple sum of demo outputs across different tax types. It is not total tax due. The app’s independent recheck covers the federal figures only; these state formulas are not rechecked, and the demo rates and allowances are deliberately fictional even where they resemble real values.

## What would make it production-ready

Store, for each jurisdiction and effective tax period: entity type and filing group, nexus determination and support, receipts sourcing, payroll/property data where applicable, apportionment factor, state adjustments, rate/brackets, minimums, deductions/credits, estimated payments, rule citations, reviewer, and approval state. Keep receipts-based taxes and margin taxes as distinct calculations. Do not add the demo state total to an actual federal return. Sales/use tax, unemployment, payroll, and local taxes are separate workstreams and out of scope.

Official starting points: [Florida corporate income tax](https://www.floridarevenue.com/taxes/taxesfees/Pages/corporate.aspx), [Texas franchise tax](https://comptroller.texas.gov/taxes/franchise/), [Ohio Commercial Activity Tax](https://tax.ohio.gov/business/commercial-activity-tax), and [Washington B&O tax](https://dor.wa.gov/taxes-rates/business-occupation-tax). See the separate fifty-state reference for research scope and limits.
