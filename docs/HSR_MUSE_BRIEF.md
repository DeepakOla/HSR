# HSR CNG Testing Network · Trust and publishing brief for Muse

**Evidence date** 28 December 2026 · **Candidate** v0.0.9 · **Release status** Owner approval required. Recheck the live pages after deployment before using screenshots or quoting a listing.

## The customer promise

HSR helps drivers compare independent CNG cylinder testing centres, check vehicle support and request or reserve a visit. The selected centre performs the test. HSR's own Rewari plant is in preparation and cannot accept vehicles. Never send drivers to a registered office or a planned facility for testing.

**English example**
Find a CNG testing centre near you. Compare published prices and estimates, check the licence date and confirm the workshop address. Book online where slots are available or call before you travel.

**हिंदी उदाहरण**
अपने पास सीएनजी सिलेंडर जाँच केंद्र खोजें। शुल्क और अनुमान की तुलना करें। लाइसेंस की तारीख और जाँच का पता देख लें। जहाँ स्लॉट उपलब्ध हैं वहाँ ऑनलाइन बुक करें, वरना जाने से पहले फ़ोन पर पुष्टि करें।

## What the engineering review found

The read-only external audit was a useful starting point. The figures below come from the repository's local D1 seed data through migration 0039. They are **not live counts, regulatory verification or advertising claims**.

| Evidence from 20 seeded listings | What it means for a driver |
|---|---|
| 12 have no heavy-vehicle support | Truck and bus prices must say “Not offered”, including when an automatic estimate exists. |
| 10 licence dates had passed, 3 were missing and 7 had future dates | Check renewal before travel. A future date in HSR is not independent evidence of current authorisation. |
| 4 marked confirmed, 11 indicative, 5 on request | Only 2 of the 4 confirmed records also had a current licence date. Never advertise estimates as guaranteed prices. |
| Only AXN had enabled weekly capacity in this snapshot | Do not promise weekday hours, weekend availability or a completion time. Recheck the actual selected date and vehicle. |

## What changed in the release candidate

- Shared vehicle and licence checks protect search, prices, quotes and booking. An unverified or expired licence cannot support a confirmed price or a reservation beyond validity. The booking day uses Indian Standard Time. Availability still depends on capacity and closures.
- Contact points to HSR Desk. Workshop directions belong to the station listing. A call, WhatsApp message or enquiry does not reserve a slot.
- The Gurugram page clarifies that results can cover nearby corridors. Do not describe every result as inside the city.
- The sitemap omits invented freshness dates. Station schema omits unknown geography. Individual blog posts use article metadata. Login and portal pages stay out of public search.
- Dark mode follows the device until the driver chooses a theme. Help and booking actions are available from service, process and blog pages. Fleet enquiries are separate from single-vehicle bookings.

## How to explain prices and availability

1. Select the vehicle and exact cylinder count. One vehicle with 1–8 cylinders can use eligible online slots. For 9–12 request assistance. Above 12 contact HSR Desk. Multiple vehicles use fleet support.
2. Compare confirmed GST-inclusive totals separately from estimates. Never add GST twice. Unknown means ask the station, not ₹0. The HSR booking fee is separate and can depend on the station, vehicle and cylinder count. Read checkout before quoting it.
3. Use “Book online” only where the current listing offers it. Explain the four checkout steps separately from the five-stage testing overview. Refund terms come from the selected checkout and published policy.
4. Never promise an automatic refund, instant refuelling, a penalty amount, a camera enforcement rollout, nationwide certification or a particular turnaround without current authoritative evidence and owner review.

## Links for research and content

| Intent | English | Hindi |
|---|---|---|
| Discover | [Home](https://hsrcng.app/) | [मुखपृष्ठ](https://hsrcng.app/hi/) |
| Compare fees | [Prices](https://hsrcng.app/pricing/) | [शुल्क](https://hsrcng.app/pricing/?lang=hi) |
| Check centres | [Directory](https://hsrcng.app/stations/) | [केंद्र](https://hsrcng.app/stations/?lang=hi) |
| Understand testing | [Process](https://hsrcng.app/how-it-works/) | [प्रक्रिया](https://hsrcng.app/hi/how-it-works/) |
| Ask the desk | [Contact](https://hsrcng.app/contact/) | [संपर्क](https://hsrcng.app/hi/contact/) |

Use dedicated /hi/ paths where translated pages exist. Interactive ?lang=hi views support readers but are not standalone Hindi search landing pages. Prioritise translated pricing and directory pages when Search Console shows demand. Publish reciprocal language links, self-canonicals and sitemap entries only once both versions have equivalent, maintained content. Keep query links working.

## Before publishing

- For every featured centre, record the source, check date, licence and renewal, supported classes, GST basis, workshop entrance, reporting hours and actual booking path. Confirm directly with the operator and check [PESO](https://peso.gov.in/). Never infer a pin or licence from the name.
- Owner checks the released build, guest checkout and payment recipient, staff access configuration, logging redaction, HTTPS headers and real Worker performance. Search Console is needed to establish indexing and demand. A code review cannot verify these settings.
- Use synthetic screenshots without personal data. Obtain owner approval before publishing, spending, creating social accounts or adding profiles. Use only confirmed owner-controlled HTTPS profiles. Never request credentials or one-time codes in a shared brief.

**Suggested first post** Show how to distinguish an estimate from a confirmed charge and find the actual testing entrance. Finish with the directory link. This is useful without endorsing a particular station or promising a price.

[Review the release branch](https://github.com/DeepakOla/HSR/tree/feat/v009-trust-copy-seo-and-theme-cleanup) · [Search sitemap guidance](https://developers.google.com/search/docs/crawling-indexing/sitemaps/build-sitemap) · [WCAG contrast guidance](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html)
