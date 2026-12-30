# Accounts and hosted profiles

Accounts are off for now. They will use Forge RPC (`rpc.bitsocialforge.com`), the default that every Bitsocial app shares through [`@bitsocial/account-client`](https://github.com/bitsocialnet/account-client), so one email and password open the same key in all of them. Forge has not opened to the public yet, and sign-up would fail. Until it does, a first post creates a key in the browser. The rest of this page describes a build that names a service.

An account is an email and password for a Bitsocial key, as specified in [BSIP-26](https://bsips.bitsocial.net/bsip-26). The browser derives everything from the password. The service stores the email and the encrypted key, and receives neither the password nor the open key. Nobody can reset a forgotten password, so sign-up offers a copy of the key. The profile is a [BSIP-14](https://bsips.bitsocial.net/bsip-14) community at the person's own key.

## Choose the service

To turn accounts on, name the service's host when you build or start the site. Without one, or with `off`, no account code ships and a first post creates a key in the browser:

```bash
VITE_ACCOUNT_SERVICE=accounts.example corepack yarn build
```

The site reads `https://accounts.example/.well-known/bitsocial-account` to find the service's API and node. `localhost` and `127.0.0.1` work over HTTP for development. `VITE_DISCUSSION_OFFLINE=1` leaves accounts out.

The site's security policy allows any `https:` address in `connect-src`, because a person can choose another service and its address is not known in advance. It also allows `https://challenges.cloudflare.com` for Turnstile, which loads during sign-up when the service asks for it.

A host that sends its own policy header, as [vercel.json](../../vercel.json) does, needs the same rule. Browsers apply both policies. To allow only the bundled services, name their hosts instead of `https:`. The desktop app has its own policy in `desktop/main.ts`, which does not load Turnstile. When the service asks for that check, sign up on the site and log in to the app.

## What asks for an account

Publishing a post, reply, run report or vote does. The draft stays in place and is published after sign-up or log-in. Browsing, downloading, running a model, comparing results and saving a run never ask.

Someone can also post without an account:

- with **Continue without email** in the sign-up dialog, which uses the key in this browser or makes one. It does not sync.
- with their own key, imported in the sign-up dialog, in the discussion or from a backup under **You**
- through their own node, set in a model's discussion settings

Sign-up uses the key already in the browser, or makes one if there is none. A log-in that would change the key asks first and keeps the old key under **You**. Sessions, the profile's state and earlier keys stay in this browser. A gateway path that shares its storage with other sites has no accounts.

## Profiles

Sign-up creates the profile on the service's node. The browser signs its first record, so the node never gets the key. A log-in only looks for a profile and never creates one. It asks the service first, then the network if live posts are on. **Set up my profile** under **You** creates one later.

After sign-up, log-in and each post, the browser copies the person's signed posts to the profile as crossposts ([BSIP-12](https://bsips.bitsocial.net/bsip-12)). It reads each post again from its hub and copies it only when the signature is valid, the key is the person's own and the hub does not use pseudonymity. If the hub's settings cannot be read, nothing is copied. A profile hosted elsewhere gets the copies too.

`#/profile` reads the community at that key and adds the posts from followed hubs. It shows only the hub posts when there is no profile. A copy cannot show that its hub still lists the post, so the page says so until the hub confirms it.

## Limits

- Changing a password, turning on a second step and deleting an account happen in the service's own settings, linked under **You**.
- A post in a hub the person does not follow is copied only while the tab that published it stays open.
- Turnstile accepts the addresses its owner lists. A mirror can usually log in but not sign up.
