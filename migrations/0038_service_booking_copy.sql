-- Only replace the original bilingual service text, preserving other content.
UPDATE localized_content
SET body=replace(replace(body,'1–6 cylinders online booking and fleet desk assistance','Book 1–8 cylinders online'),'Book online slots for 1 to 6 cylinders at enabled partner centres, or contact the HSR Fleet Desk for commercial cab unions, buses, and 7–12 cylinder trucks.','Book one vehicle at an enabled centre. For 9 or more cylinders, ask HSR Desk for assistance. For multiple vehicles, contact the Fleet Desk.')
WHERE page_key='services' AND locale='en'
 AND instr(body,'1–6 cylinders online booking and fleet desk assistance') AND instr(body,'Book online slots for 1 to 6 cylinders at enabled partner centres, or contact the HSR Fleet Desk for commercial cab unions, buses, and 7–12 cylinder trucks.');
UPDATE localized_content
SET body=replace(replace(body,'1–6 सिलेंडर ऑनलाइन बुकिंग व फ्लीट डेस्क','1–8 सिलेंडर ऑनलाइन बुक करें'),'ऑनलाइन बुकिंग वाले केंद्रों पर 1 से 6 सिलेंडर का स्लॉट बुक करें या 7–12 सिलेंडर वाले ट्रक-बस के लिए HSR Fleet Desk से संपर्क करें।','एक वाहन के लिए उपलब्ध केंद्र चुनें। 9 या अधिक सिलेंडर के लिए HSR डेस्क और कई वाहनों के लिए फ्लीट डेस्क से संपर्क करें।')
WHERE page_key='services' AND locale='hi'
 AND instr(body,'1–6 सिलेंडर ऑनलाइन बुकिंग व फ्लीट डेस्क') AND instr(body,'ऑनलाइन बुकिंग वाले केंद्रों पर 1 से 6 सिलेंडर का स्लॉट बुक करें या 7–12 सिलेंडर वाले ट्रक-बस के लिए HSR Fleet Desk से संपर्क करें।');
