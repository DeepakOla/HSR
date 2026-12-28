# @hsrcngbot · production owner only

Optional. Leave disabled until the owner approves activation. Use a trusted terminal
with transcription and debug logging off. Never put values in Git, chat, history or
preview. Provision the three named variables below into a short-lived PowerShell 7
session from a password manager. The webhook secret should be random, 32–256
characters from A–Z, a–z, digits, underscore and hyphen. Allow only 1–10 positive
private chat IDs separated by commas. Owner and selected central staff see the same
limited data. Each must first start a private conversation with @hsrcngbot.

## 1. Bind the secrets

In the correct Cloudflare account use Workers & Pages → hsr → Settings → Variables
and Secrets → Secret. Use the three names below. Alternatively, from a trusted,
reviewed checkout with Node 24 and an authenticated cf CLI, use the commands below.
Pinned cf 1.2.0 uses **workers secrets update**, not **workers secrets put**.
Each update creates a version. The wrapper keeps values out of OS command-line
arguments and silences CLI output. Stop on any failure.

```powershell
$names = 'TELEGRAM_BOT_TOKEN','TELEGRAM_WEBHOOK_SECRET','TELEGRAM_ALLOWED_CHAT_IDS'
foreach ($name in $names) {
  if (![Environment]::GetEnvironmentVariable($name)) { throw "Missing $name" }
}
if ($env:TELEGRAM_WEBHOOK_SECRET -cnotmatch '^[A-Za-z0-9_-]{32,256}$' -or
    $env:TELEGRAM_ALLOWED_CHAT_IDS -notmatch '^[1-9][0-9]{0,14}(,[1-9][0-9]{0,14}){0,9}$') { throw 'Check settings' }
foreach ($name in $names) {
  node --input-type=module -e '
    const name = process.argv[1];
    const value = process.env[name];
    for (const key of Object.keys(process.env)) if (key.startsWith("TELEGRAM_")) delete process.env[key];
    process.argv = [process.execPath,"cf","workers","secrets","update",name,"--worker","hsr","--type","secret_text","--text",value];
    await import("./node_modules/cf/bin/cf");
  ' $name *> $null
  if ($LASTEXITCODE -ne 0) { throw "Binding failed for $name" }
}
```

Set **production build variable** `HSR_TELEGRAM_ENABLED=1` and run the approved
production build with all three secrets available. Confirm subrequest traces and
invocation logs are off. The bot credential occurs in Telegram request URLs.
Keep preview disabled. Verify an unauthenticated webhook POST is rejected.

## 2. Register only message updates

Run after the enabled production version is serving. This replaces any existing
webhook for this bot. The command verifies the bot username and prints no API data.

```powershell
node --input-type=module -e '
  try {
    const base = "https://api.telegram.org/bot" + process.env.TELEGRAM_BOT_TOKEN + "/";
    const send = async (method, body) => {
      const response = await fetch(base + method, {method:"POST",redirect:"error",
        headers:{"content-type":"application/json"},body:JSON.stringify(body),signal:AbortSignal.timeout(10000)});
      const data = await response.json();
      if (!response.ok || !data.ok) throw Error();
      return data.result;
    };
    const key = process.env.TELEGRAM_WEBHOOK_SECRET;
    if (!/^[A-Za-z0-9_-]{32,256}$/.test(key || "") || (await send("getMe",{})).username.toLowerCase() !== "hsrcngbot") throw Error();
    await send("setWebhook",{url:"https://hsrcng.app/api/webhooks/telegram",
      secret_token:key,allowed_updates:["message"]});
  } catch {process.exitCode=1}
'
if ($LASTEXITCODE -ne 0) { throw 'Webhook setup failed' }
```

Close the session. Check /today, /enquiries, /status with a marketplace reference
and /admin. Check an unlisted account receives no data. No UTRs or customer details
belong in chat. Duplicate suppression lasts ten minutes within one isolate. D1 is
authoritative. To disconnect, remove the webhook via deleteWebhook, remove the
production opt-in and rebuild. Rotate exposed credentials before reconnecting.
