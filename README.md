# ⚡ AutoDM Pro: your own ManyChat for Instagram

A complete Instagram DM automation app that you open in your browser, on laptop or phone. It uses Instagram's official API, the same one ManyChat uses, so your account stays safe.

## What's inside

| ManyChat feature | AutoDM Pro |
|---|---|
| Visual flow builder (drag steps, connect arrows) | ✅ |
| Comment → DM on posts and reels (any post or specific posts) + public comment replies | ✅ |
| DM keyword triggers (contains / exact / any text) | ✅ |
| Story reply and story mention triggers | ✅ |
| Welcome message (first DM) and default reply | ✅ |
| Messages with images, buttons (link or next step) and quick replies | ✅ |
| Collect input: email, phone, number or text, with validation and retry | ✅ |
| Conditions (tag, field, **follows you** → follow-to-unlock) | ✅ |
| Actions: add/remove tags, set fields, hand off to a human, webhooks | ✅ |
| Delays, Randomizer (A/B tests), Start another automation | ✅ |
| AI replies (free Gemini or Groq key, or OpenAI) as a step or default reply | ✅ |
| Live Chat inbox: reply yourself, pause/resume the bot, send an automation | ✅ |
| Contacts CRM: tags, custom fields, search, CSV export | ✅ |
| Broadcasting to tags (only to people inside Instagram's 24-hour window) | ✅ |
| Conversation starters (ice breakers) | ✅ |
| Analytics: runs, DMs sent, link clicks, CTR, leads, a chart per day | ✅ |
| Click tracking on every link button | ✅ |
| 10 ready-made templates | ✅ |
| "Connect Instagram" login button, with tokens renewed automatically | ✅ |
| STOP unsubscribes people, and "delete my data" deletes their data | ✅ |

**What it costs:** ₹0. Hosting is on Render's free plan, the database is MongoDB Atlas free, and the Instagram API is free.

---

## Setup: everything in your browser (about 30 minutes, once)

A laptop browser is easiest for setup. After that you can manage everything from your phone.

### 1. Put the code on GitHub
1. Unzip `AutoDM Pro.zip` on your computer.
2. On **github.com**, click **New repository**, name it `flowdm`, make it **Private**, then click **Create**.
3. Click **"uploading an existing file"**, drag in **everything inside** the `flowdm` folder (including the `public` and `test` folders), then click **Commit changes**.

### 2. Create a free database
1. On **mongodb.com/atlas**, sign up and create a **free M0 cluster**.
2. Under **Database Access**, add a user and write down the password.
3. Under **Network Access**, click **Add IP Address**, then **Allow access from anywhere**.
4. Click **Connect → Drivers** and copy the string that starts with `mongodb+srv://…`. Replace `<password>` with your password.

### 3. Deploy on Render
1. On **render.com**, sign in with GitHub, then go to **New → Blueprint** and pick your `flowdm` repo.
2. Render reads `render.yaml` and asks for three values:
   - `MONGODB_URI`: paste the string from step 2.
   - `IG_APP_ID` and `IG_APP_SECRET`: leave these empty for now (you'll add them in step 5).
3. Click **Apply**. After a few minutes you get a link like `https://flowdm-xxxx.onrender.com`.
4. Open the link and **create your dashboard password**. That's your AutoDM Pro. Bookmark it, including on your phone.

### 4. Copy your webhook details
In AutoDM Pro, go to **Settings → Instagram account**. You'll see a **Callback URL**, a **Verify token**, and under "More URLs" an **OAuth redirect URI** and a **Privacy policy URL**, each with a **Copy** button. You need them in the next step.

### 5. Create the Meta app
1. On **developers.facebook.com**, go to **My Apps → Create app**, choose the use case **"Manage messaging & content on Instagram"**, and create it.
2. Open **Instagram → API setup with Instagram login**.
3. Copy the **Instagram app ID** and **Instagram app secret**. In Render, go to your service → **Environment**, set `IG_APP_ID` and `IG_APP_SECRET`, and click **Save**. Render restarts the app by itself.
4. **Set up Instagram business login**: add your **OAuth redirect URI** from AutoDM Pro.
5. **Configure webhooks**: paste the **Callback URL** and **Verify token** from AutoDM Pro, click **Verify and save**, then subscribe to **comments**, **messages** and **messaging_postbacks**.
6. Under **App settings → Basic**, paste the **Privacy policy URL** and the **Data deletion URL** from AutoDM Pro, pick a category, then switch the app to **Live**. Meta may ask for Business Verification or App Review; follow its steps.
7. In the Instagram app on your phone, go to **Settings → Messages and story replies → Message controls → Connected tools** and turn on **Allow access to messages**. Your account must be a **Creator or Business** account.

### 6. Connect and go live 🎉
1. In AutoDM Pro, go to **Settings** and click **📷 Connect Instagram**, then log in on Instagram's page. You'll come back connected.
2. Go to **Automations → New automation → "Comment → send link"**, put your link on the button, and switch it **Live**.
3. From a second Instagram account, comment `LINK` on one of your reels. You'll get a DM within seconds, and it also shows up in **Live Chat**.

### 7. Keep it awake (optional, 2 minutes)
Render's free plan sleeps after 15 quiet minutes, so the first DM after a quiet spell can take up to a minute. To prevent that, create a free monitor on **uptimerobot.com** that opens `https://YOUR-LINK/health` every 5 minutes.

---

## Tips
- **The comment rule:** Instagram lets you send one DM to a commenter until they reply. That's why the templates start with a button like "Send me the link": tapping it opens the chat, and the rest of the flow runs.
- **The 24-hour rule:** you can message people only within 24 hours of their last message. Live Chat and Broadcasting show who's inside that window.
- **Free AI:** get a key at aistudio.google.com/apikey and paste it in **Settings → AI replies**. Then write "About you" notes so the AI answers in your style.
- **Leads to Google Sheets:** create a Make.com or Pabbly scenario with a webhook, then paste its URL in **Settings → Integrations**.
- **If something isn't working,** check **Settings → Activity log** first. Errors from Instagram show up there in plain words.

## Run it on your computer (optional)
```bash
npm install
npm test          # plays 48 fake Instagram conversations through the app
DRY_RUN=true npm start   # http://localhost:3000, test mode (nothing is sent)
```

## Files
`server.js` web server and API · `engine.js` runs your flows · `ig.js` Instagram API · `store.js` database · `public/` the web app (`app.js` pages, `builder.js` flow builder, `templates.js` templates) · `test/simulate.js` end-to-end test
