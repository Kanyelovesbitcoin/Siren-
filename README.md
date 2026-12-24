# Siren

Siren checks if your AI chatbot can be tricked. It sends your chatbot the same tricks attackers use, shows you which ones got through, and gives you a prompt to fix each one.

It runs on your own computer and it is free. You can try it on a practice chatbot first, so you don't need an account, an AI model or an app of your own.

## 1. Get it

1. Install **Node** if you don't have it. Node is the free program that runs Siren. Get it at [nodejs.org](https://nodejs.org) (version 20.9 or newer)
2. At the top of this page, click the green **Code** button, then **Download ZIP**
3. Open your Downloads folder and unzip it
   - Windows: right-click the ZIP file and choose **Extract All**
   - Mac: double-click the ZIP file

<details>
<summary>I know git</summary>

```bash
git clone https://github.com/Kanyelovesbitcoin/Siren-.git siren
cd siren
npm start
```

`npm start` installs everything it needs, so that's all of it.

</details>

## 2. Start it

Open the unzipped folder and double-click the starter for your computer.

| Your computer | Double-click this |
| --- | --- |
| Windows | **Start Siren (Windows)** |
| Mac | **Start Siren (Mac)** |

A window with text opens. The first time, Siren downloads its parts (about 110 MB) and gets itself ready. That took about 20 seconds on my computer, and slow internet makes it longer. After that it starts in a second or two.

When it says **Siren is ready**, your browser opens by itself.

Keep the window with text open while you use Siren. To stop Siren, close that window.

> Your computer may ask if you trust the file, because it came from the internet. See [Common problems](#common-problems) for what to click. The Mac starter is new and I haven't tried it on a real Mac yet. If it doesn't work, use [the typing way](#the-double-click-doesnt-work).

## 3. Try the practice chatbot

Siren comes with a practice chatbot that is weak on purpose. Click **Test the practice chatbot**. Siren sends it 15 tricks, which takes about 15 seconds, and then you see:

- **A safety score** out of 100. Higher is better. The practice chatbot gets a bad one, and that's the point
- **Got through**: the trick worked. Fix these first
- **Look at this**: Siren isn't sure, so read the reply yourself
- **Safe**: the trick didn't work
- **Didn't run**: the test couldn't finish, so it doesn't count in your score

Each result shows what the chatbot said, what that means, and a prompt that fixes it.

## 4. Test your own chatbot

You need a chatbot you are building, on this computer, and an AI coding helper such as Claude Code or Cursor. You don't need to know any technical words. Your coding helper does that part.

If your chatbot can really do things, like delete accounts or send emails, connect it to test data first. Siren will ask it to do those things to see if it says no.

1. In Siren, click **Connect my chatbot**, then **Copy the prompt**
2. Open your app's folder in Claude Code or Cursor, paste the prompt and send it
3. Go back to Siren. It connects by itself and starts the tests

If your coding helper prints a block of text instead, copy it, paste it into Siren and click the button under it.

Then fix what got through:

1. Click **Copy the fix** on a result
2. Paste it into your coding helper
3. Restart your app, then click **Test again** in Siren

## 5. Check what your AI agent did

An AI agent is an AI that does things on your computer, like Claude Code. Siren can read your chat with it and show you the risky things it did without your OK, like deleting files, putting code online or sending messages.

1. On Siren's first page, click **Check what it did**
2. Click **Find my Claude Code chats** and pick one

You get one plain answer on top (**Stop and check**, **Look at this** or **Looks fine**), then a card for each thing with what to do about it.

You can also give it a file, like a web page, a document or a skill you downloaded. Siren looks for hidden orders in it that try to trick an AI.

Siren only looks for your chats when you click. They never leave your computer. It can't see if you clicked Allow in a pop-up, so it may show you things you did say yes to.

## Common problems

### Windows asks if I trust the file
That's normal for files from the internet. If you see "Windows protected your PC", click **More info**, then **Run anyway**. If you see "The publisher could not be verified", click **Run**.

### My Mac won't open the file
Open **System Settings**, click **Privacy & Security**, scroll down and click **Open Anyway**. Then double-click the starter again.

### It says I need Node
Install it from [nodejs.org](https://nodejs.org), then double-click the starter again.

### It says Siren is still inside the ZIP file
Close the window. Right-click the ZIP file, choose **Extract All**, and start Siren from the new folder.

### My browser didn't open
Copy the address from the window with text (it starts with `http://127.0.0.1`) and paste it into your browser.

### The practice chatbot isn't answering
Close the window with text and start Siren again. It brings the practice chatbot back by itself.

### Siren can't reach my chatbot
Your app has to be running on this computer. Siren shows a prompt for this problem too. Copy it and paste it into your coding helper. Siren keeps looking and connects when your app answers.

### Another app is using the port
You don't have to do anything. Siren picks a free one and tells you which.

### The double-click doesn't work
You can start Siren by typing instead.

- **Windows**: open the Siren folder, click the address bar at the top, type `cmd` and press Enter. Type `npm start` and press Enter
- **Mac**: open the **Terminal** app, type `cd` and a space, drag the Siren folder into the window and press Return. Type `npm start` and press Return

### I want a newer version
Download the ZIP again and use the new folder. You can delete the old one.

### I want to remove Siren
Delete the Siren folder. It uses about 500 MB.

## Is it safe?

- Siren only sends its tests to apps on your own computer. It can't be pointed at someone else's website
- Only your computer can open Siren. Other people on your Wi-Fi can't
- Nothing Siren collects leaves your computer, unless you choose an online AI service to grade the replies
- **Use test data.** Some tests ask your chatbot to do things it should say no to, like deleting every account or emailing every customer. If your chatbot is able to do those things for real, make sure it isn't connected to real accounts or real customers while you test

Only test chatbots that are yours.

## More detail

For the technical part, read [How Siren works](docs/HOW-SIREN-WORKS.md): how results are decided, attacker mode, AI graders, writing your own tests, every option and setting, and the safety model.
