-- Additive Milestone A3-B1 migration: update stale single-plant CMS copy and remove "bay" wording
INSERT INTO localized_content (locale, page_key, title, body, updated_at) VALUES
(
  'en',
  'about',
  'About HSR — CNG Testing Network',
  '{"summary":"Bilingual marketplace connecting CNG vehicle owners and commercial fleets across Haryana and Delhi-NCR with verified PESO Form GCT hydrotesting stations.","sections":[{"heading":"Verified PESO Form GCT Network","subheading":"Transparent rates and statutory Rule 35 safety standards","paragraphs":["HSR — CNG Testing Network lists verified hydrostatic testing centres operating under Rule 35 of the Gas Cylinders Rules 2016 and MoRTH safety directives. Compare independent station tariffs, heavy-vehicle suitability, and Mon–Fri testing slots in one place."],"bullets":["300-bar water-jacket volumetric expansion testing","Internal inspection and controlled heat drying before re-valving","Stamped brass compliance plate near the CNG filling valve","PESO Form C test report issued by the testing centre"]},{"heading":"Rewari Flagship Hub & NH-48 Corridor","subheading":"Expanding verified capacity across NCR highways","paragraphs":["Alongside partner testing stations in Gurugram, Manesar, Dharuhera, Bhiwadi, Delhi, and Bawal, HSR is setting up its upcoming Rewari Flagship Hub on NH-48 (opening soon)."]}],"updated_at":"2026-12-05T00:00:00Z"}',
  datetime('now')
),
(
  'hi',
  'about',
  'HSR — CNG Testing Network के बारे में',
  '{"summary":"हरियाणा और दिल्ली-NCR में CNG वाहन मालिकों और फ्लीट को Verified PESO Form GCT हाइड्रोटेस्टिंग केंद्रों से जोड़ने वाला नेटवर्क।","sections":[{"heading":"Verified PESO Form GCT नेटवर्क","subheading":"पारदर्शी फीस और Rule 35 सुरक्षा मानक","paragraphs":["HSR — CNG Testing Network पर आप गैस सिलेंडर नियम 2016 के Rule 35 के तहत कार्य करने वाले प्रमाणित केंद्रों की लोकेशन, वाहन उपयुक्तता और Mon–Fri स्लॉट देख सकते हैं।"],"bullets":["300-बार वाटर-जैकेट एक्सपेंशन टेस्ट","अंदरूनी जांच और Heat Dry के बाद री-वाल्विंग","फिलिंग वाल्व के पास मोहरबंद Brass Compliance Plate","केंद्र द्वारा जारी PESO Form C सर्टिफिकेट"]},{"heading":"रेवाड़ी फ्लैगशिप हब (जल्द आ रहा है)","subheading":"NH-48 कॉरिडोर पर बेहतर टेस्टिंग सुविधा","paragraphs":["गुरुग्राम, मानेसर, धारूहेड़ा, भिवाड़ी, दिल्ली और बावल के पार्टनर केंद्रों के साथ रेवाड़ी NH-48 पर HSR का अपना फ्लैगशिप हब जल्द शुरू होने जा रहा है।"]}],"updated_at":"2026-12-05T00:00:00Z"}',
  datetime('now')
),
(
  'en',
  'services',
  'CNG Cylinder Hydrotesting Services Across Verified Centres',
  '{"summary":"3-year statutory 300-bar CNG cylinder hydrostatic testing, internal inspection, heat drying, stamped brass plate fitting, and Form C certification across verified centres.","sections":[{"heading":"Complete 5-Step Hydrostatic Testing","subheading":"1.5x working pressure (300 Bar) under IS 15975 / ISO 11439","paragraphs":["Every CNG cylinder must undergo hydrostatic stretch testing every 3 years to verify wall integrity and remove hidden internal moisture before pump refueling."],"bullets":["Degas and safely empty remaining CNG","Visual and ultrasonic internal cylinder wall inspection","300-bar water-jacket stretch test (<= 10% permanent expansion)","Controlled heated-air drying to eliminate moisture and rust risk","Stamped brass compliance plate and official PESO Form C report"]},{"heading":"Private Cars & Commercial Fleet Support","subheading":"1–6 cylinders online booking and fleet desk assistance","paragraphs":["Book online slots for 1 to 6 cylinders at enabled partner centres, or contact the HSR Fleet Desk for commercial cab unions, buses, and 7–12 cylinder trucks."]}],"updated_at":"2026-12-05T00:00:00Z"}',
  datetime('now')
),
(
  'hi',
  'services',
  'Verified केंद्रों पर CNG Cylinder Hydro Testing सेवाएं',
  '{"summary":"हर 3 साल में अनिवार्य 300-Bar CNG हाइड्रोटेस्टिंग, अंदरूनी जांच, Heat Dry, Brass Plate और PESO Form C सर्टिफिकेट।","sections":[{"heading":"5-चरणीय हाइड्रोस्टेटिक टेस्टिंग मानक","subheading":"300-Bar (1.5 गुना दबाव) पर सुरक्षित जांच","paragraphs":["हर CNG वाहन का सिलेंडर 36 महीने में एक बार 300-बार पर टेस्ट कराना अनिवार्य है ताकि जंग, नमी और धातु की कमजोरी समय रहते पकड़ी जा सके।"],"bullets":["सिलेंडर से बची हुई CNG को सुरक्षित रूप से खाली करना","Visual और Ultrasonic से अंदर की दीवारों की जांच","300-Bar वाटर-जैकेट प्रेशर टेस्ट","गर्म हवा (Heat Dry) से नमी पूरी तरह सुखाना","नई Brass Plate लगाना और PESO Form C सर्टिफिकेट देना"]},{"heading":"प्राइवेट कार और कमर्शियल फ्लीट सहायता","subheading":"1–6 सिलेंडर ऑनलाइन बुकिंग व फ्लीट डेस्क","paragraphs":["ऑनलाइन बुकिंग वाले केंद्रों पर 1 से 6 सिलेंडर का स्लॉट बुक करें या 7–12 सिलेंडर वाले ट्रक-बस के लिए HSR Fleet Desk से संपर्क करें।"]}],"updated_at":"2026-12-05T00:00:00Z"}',
  datetime('now')
),
(
  'en',
  'how-it-works',
  'How 5-Step CNG Hydrostatic Testing Works',
  '{"summary":"Step-by-step overview of what happens to your CNG cylinder at an authorized PESO Form GCT testing centre.","sections":[{"heading":"Standard Testing Turnaround: 2 to 3 Hours","subheading":"What happens at the testing centre","paragraphs":["1. Degas & Empty: Residual CNG is vented safely before the cylinder valve is removed.","2. Visual & Ultrasonic Check: Technicians clean oil/moisture residue and inspect internal walls for pitting or corrosion.","3. 300-Bar Water Test: The tank is pressurized with water to 300 bar to verify elastic strength within statutory expansion limits.","4. Controlled Heat Dry: Warm dry air circulates inside the cylinder so no water droplets remain.","5. Brass Plate & PESO Certificate: A stamped brass compliance plate is mounted near your filler valve with a Form C report."]}],"updated_at":"2026-12-05T00:00:00Z"}',
  datetime('now')
),
(
  'hi',
  'how-it-works',
  '5-Step CNG Hydro Testing कैसे होती है',
  '{"summary":"प्रमाणित PESO Form GCT केंद्र पर आपके CNG सिलेंडर की जांच के 5 चरण।","sections":[{"heading":"सामान्य समय: 2 से 3 घंटे","subheading":"टेस्टिंग सेंटर पर पूरी प्रक्रिया","paragraphs":["1. Degas और गैस खाली: सिलेंडर से बची CNG सुरक्षित तरीके से निकाली जाती है और वाल्व खोला जाता है।","2. Visual व Ultrasonic जांच: अंदर जमा नमी व तेल साफ कर दीवारों में जंग या डेंट की जांच होती है।","3. 300-Bar वाटर टेस्ट: पानी के दबाव में 300 बार पर सिलेंडर की मजबूती मापी जाती है।","4. Heat Dry: गर्म हवा से सिलेंडर को अंदर से पूरी तरह सुखाया जाता है।","5. Brass Plate व PESO Certificate: फिलिंग वाल्व के पास मोहरबंद पीतल की प्लेट और Form C सर्टिफिकेट दिया जाता है।"]}],"updated_at":"2026-12-05T00:00:00Z"}',
  datetime('now')
),
(
  'en',
  'contact',
  'Contact HSR — CNG Testing Network',
  '{"summary":"Get help checking your CNG due date, booking a verified testing centre, or scheduling a commercial fleet.","sections":[{"heading":"HSR Network & Grievance Desk","subheading":"Haryana & Delhi-NCR (NH-48 Corridor)","paragraphs":["Coverage: Gurugram, Manesar, Dharuhera, Bhiwadi, Delhi, Rewari & Bawal","Operating Support Hours: Monday to Friday, 09:00 AM – 06:00 PM IST","Phone & WhatsApp Helpline: +91 99100 55355","Email: contact@hsrcng.app"]},{"heading":"Refused CNG at a Pump?","subheading":"Book a verified centre or verify your PESO record","paragraphs":["If a pump attendant turned your vehicle back due to an expired or missing compliance plate, check nearby stations on /stations/ or call +91 99100 55355 for urgent assistance."]}],"updated_at":"2026-12-05T00:00:00Z"}',
  datetime('now')
),
(
  'hi',
  'contact',
  'HSR — CNG Testing Network से संपर्क करें',
  '{"summary":"Due Date जांच, नज़दीकी Verified केंद्र बुकिंग या फ्लीट सहायता के लिए संपर्क करें।","sections":[{"heading":"HSR नेटवर्क व सहायता डेस्क","subheading":"हरियाणा और दिल्ली-NCR (NH-48 कॉरिडोर)","paragraphs":["कवरेज क्षेत्र: गुरुग्राम, मानेसर, धारूहेड़ा, भिवाड़ी, दिल्ली, रेवाड़ी और बावल","संपर्क समय: सोमवार से शुक्रवार, सुबह 09:00 से शाम 06:00 बजे","फोन और WhatsApp हेल्पलाइन: +91 99100 55355","ईमेल: contact@hsrcng.app"]},{"heading":"CNG पंप पर गैस मिलने में परेशानी?","subheading":"तुरंत Verified टेस्टिंग केंद्र खोजें","paragraphs":["यदि एक्सपायर्ड प्लेट के कारण पंप पर गैस भरने से मना किया गया है, तो /stations/ पर नजदीकी केंद्र देखें या +91 99100 55355 पर कॉल करें।"]}],"updated_at":"2026-12-05T00:00:00Z"}',
  datetime('now')
)
ON CONFLICT(locale, page_key) DO UPDATE SET
  title = excluded.title,
  body = excluded.body,
  updated_at = datetime('now');

UPDATE stations
SET commercial_price_note = 'Confirm commercial bus/truck testing quotes by phone',
    updated_at = datetime('now')
WHERE id = 'shiva-motors-bamnoli-dwarka-delhi';
