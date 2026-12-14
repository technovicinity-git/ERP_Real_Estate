# SMS, e-mail and messages

Connecting your SMS gateway and mail server, changing the wording of messages, and checking what was sent.

## Providers {#providers}

Administration ▸ **Integrations** has two lists: **E-mail** and **SMS**. Your company uses its own accounts with these providers; the ERP only sends through them.

1. **Add e-mail provider** (your mail server's SMTP host, port, user and password) or **Add SMS provider** (your gateway's address, API key and the **Sender ID / masking** approved for you). A ready-made setting fills most fields for well-known providers.
2. **Send test** to your own e-mail address or mobile number. The result shows at once and is written to the message log.
3. Add a second provider if you have one: if the first one fails, the next one is tried. Use the arrows to set the order, and **Enabled** to switch one off without deleting it.

Passwords and API keys are stored encrypted and never shown again; leave the field empty when you edit a provider to keep the saved one.

Without an SMS provider, SMS messages are logged as **failed** and nothing else breaks — reminders simply aren't delivered.

## Message templates {#templates}

Administration ▸ **Message templates** lists every message the ERP sends: due reminders, overdue reminders, the thank-you SMS after a receipt, approval notices, scheduled reports, and so on — each in English and Bangla.

- Edit the text, insert values (customer name, amount, due date…) with the buttons, and check **Preview with example values**.
- For SMS the counter shows the characters and how many SMS it takes. Bangla text is sent as Unicode, which fits fewer characters per SMS.
- **Reset to default** brings back the original wording. Templates you changed are marked **Changed**.

## Automatic messages {#automations}

The real estate reminders run every day at 10:00 (Asia/Dhaka): a few days before a due date (the number of days is a setting), on the due date, and every Saturday while something is overdue — one SMS per customer, not one per installment. Each money receipt sends a thank-you SMS in the language of the receipt. Changing when they run is a customization your implementation team makes.

## Message log {#log}

Administration ▸ **Message log** lists every e-mail and SMS the ERP sent or tried, with its status (**Queued**, **Sending**, **Sent**, **Failed**), the provider used and the number of attempts. Open a message to see its text and the provider's reply. **Send again** queues a failed message once more.
