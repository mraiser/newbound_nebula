# Nebula app

The Nebula app puts your Newbound devices, and your phones, on one private network, so they reach each other across the internet as if they were on the same home Wi-Fi.

## What it's for

Nebula is open-source overlay network software from Slack ([slackhq/nebula](https://github.com/slackhq/nebula)). An overlay network is a private network that runs on top of the internet: each device gets an extra address, such as `192.168.100.3`, that only the other members can reach. Traffic between members is encrypted, and it goes directly from device to device.

The Nebula app does this work for you. It installs the Nebula engine, creates a network, signs a certificate for each member (the certificate proves that a device is a member), and sends it to your other Newbound devices over the connection they already have. Your devices find each other through Newbound itself, so for Newbound devices you don't need a public server. Phones are the exception: they need one device with a public address, called a lighthouse.

Other apps use the network too. Peers and Calls work across the internet when both devices are in the same Nebula network.

## Before you start

- You need to be signed in as an admin, on this device and on every device you manage from here.
- To install the Nebula app on your first device, open the **Development** app, press **⎇ git** at the top, then **⇩ import from git**, and import `https://github.com/mraiser/newbound_nebula`. Restart Newbound once, then turn the app on in **Applications**.
- The device needs `curl` and `tar` to download the engine, and internet access to GitHub for the release list. Without GitHub, you can paste a release URL instead.
- To add another device as a member, it needs to be connected in the **Peers** app. A peer is another device running Newbound.
- Starting a tunnel needs a permission from the operating system. The app tells you what to do on your system (see "Start the network").

## How to use it

### Install the engine

1. Open **Nebula**. The **engine** row at the top shows the installed version, or says it's not installed.
2. Press **Check for updates**. The app lists the Nebula releases.
3. Choose a **version**. **platform** is already set to this computer's build. If you choose another one, the app warns you that it won't run here.
4. Press **Install**. The device downloads the release and unpacks it.

If the device and your browser both can't reach GitHub, the app says so. Paste the address of a release file in the box below and press **Install from URL**.

On Linux, installing a new engine removes its network permission. The app tells you to grant it again (see "Start the network").

### Create a network

1. Press **New network** in the header. It shows once the engine is installed.
2. The dialog proposes a name, a subnet and a port that no other network on this device uses. Change them if you like. The name can only have letters, digits, `-` and `_`.
3. If another network or another program already uses that port, a warning appears. Choose another port.
4. Press **Create network**.

This device becomes the network's owner. It holds the network's CA key, the key that signs every member's certificate. The CA is valid for 10 years. This device gets the first address of the subnet, for example `192.168.100.1`.

### Start the network

1. Click the network in the list. Its page opens on the **Service** tab.
2. Press **Run now**. The tunnel runs while Newbound runs. Press **Stop** to stop it.
3. Turn on **Start at boot** to start the network each time Newbound starts.

Creating the network device on your computer needs a permission. The hint under **Run now** says what your system needs:

- **Linux**: the engine needs the `cap_net_admin` permission once. The page shows the exact `sudo setcap` command with **Copy**. Run it in a terminal, then press **Run now** again. Do it again after every engine update.
- **macOS**: only root can create the tunnel. The page shows a `sudo` command to start the tunnel yourself in Terminal. The tunnel stops when you close Terminal or restart the Mac.
- **Windows**: start Newbound with **Run as administrator**. Keep `wintun.dll` from the Windows release next to `nebula.exe`.

If the tunnel doesn't start, the page says why in one sentence, and shows the engine's own output under **Details**.

On a computer with systemd, the **Service** tab also has **Installed as systemd service**, **Running (systemd)** and **Restart**. They install and control a system service for this network. They run `sudo`, and the page can't type a password for it, so they need `sudo` without a password, or Newbound running as root.

### Add one of your devices

1. Open the network and click the **Members** tab.
2. Press **Add member**.
3. Choose the peer in the list. Only connected peers appear.
4. The dialog proposes the next free address. Add **groups** if you use them (comma separated, no spaces).
5. Press **Sign & deliver**.

This device signs a certificate, sends it to the peer over the Newbound connection, and the peer joins at once. Then the app runs **Sync mesh** by itself, so every member learns the new member's address. On the new member, open the Nebula app and press **Run now** there.

A device can be in only one network of each name. If the peer already has a different network with this name (its own `nebula1`, say), the app says so and changes nothing on it. Create a network with another name to add that peer.

### Keep members connected

Press **Sync mesh** on the **Members** tab when a member's address may have changed, or when a member was offline. It collects every member's addresses through Newbound and sends the full list to all of them. It also sends the list of removed members.

### Add a phone

A phone needs at least one lighthouse with a public address (see "Add a lighthouse"). Save your changes first.

1. On the **Members** tab, press **Add a phone**.
2. Type a **phone name**. **extra groups** is optional. Every phone gets the groups `member` and `phone`.
3. Press **Make join code**.
4. Press **Show code** and scan it with the phone. The code is blurred until you press the button, because anyone who sees it can join as this phone.

The code disappears after 10 minutes, and when you close the dialog. You can also use **Download .nbjoin**, **Copy link**, or **Download for Mobile Nebula**, a file for Defined Networking's Mobile Nebula app. These files hold the phone's private key: send them only to the phone, then delete them.

If the phone made its own key, click "The phone made its own key? Paste its public key" instead. Paste the key and press **Sign the key**. The result has nothing secret in it. For Mobile Nebula, use **Copy certificate** and **Copy CA** and paste them into the phone app.

**Invite over home Wi-Fi** is shown, but disabled. It's planned.

### Add a lighthouse

Newbound devices don't need one. Phones do, and so do two devices whose routers block every direct path.

1. Open the **Lighthouses** tab and press **Add lighthouse**.
2. Choose the peer, and type its **private ip** (its address on the network), its **public ip** and its **port**.
3. Press **Save lighthouse**, then **Save configuration**.

If this device itself is the lighthouse, turn on **this host is a lighthouse (publicly reachable)** on the **Service** tab and type its **public address (for phones)**.

### Remove a member

On the **Members** tab, open the member's ⋯ menu, choose **Remove…** and confirm.

Its certificate goes on the network's blocklist. This device, and every Newbound member the page can reach, refuses that certificate after that. Members that were offline get the list at the next **Sync mesh**. Removed members are listed below the members table. To bring one back, add it again.

### Change a network's settings

The **Service** tab has the network's **network interface**, **port**, **private subnet**, **private ip address** and **groups**. The **Advanced** tab has **Override the other tabs with raw YAML**, for writing Nebula's configuration file by hand.

**Save configuration** is in the header while a network is open; the tab row says **unsaved changes** when something changed. Press it, or Ctrl+S (⌘S on a Mac). Saving doesn't restart the tunnel: press **Stop** and **Run now** to apply the changes. Esc or **Nebula** in the header returns to the list, and asks first if you have unsaved changes.

### Manage another device from here

The menu at the top of the home (**Select Peer**) lists your connected peers. Choose one, and the whole app works on that device instead of this one. Choose **(local)** to return to this device.

If that peer doesn't have the Nebula app, the page offers **Install on this peer**. The peer downloads the app from this device and turns it on. Then press **Reboot device** to restart it once.

## Features

The engine

- `NEB-01` The **engine** row shows the installed Nebula version and release file, or that none is installed. **Refresh** reads it again.
- `NEB-02` **Check for updates** lists the Nebula releases, without pre-releases. The device asks GitHub first, and your browser asks if the device can't.
- `NEB-03` **platform** starts on this computer's build. Another choice shows a warning, and **Install** asks you to confirm.
- `NEB-04` **Install** downloads the chosen release on the device and unpacks it.
- `NEB-05` **Install from URL** installs a release from an address you paste.
- `NEB-06` **New network** waits until an engine is installed: the header doesn't offer it, and the list says why.

Networks

- `NEB-07` The list shows each network with a dot that's lit while it runs, an **owner** or **joined** tag, and a **service** tag when a systemd service is installed.
- `NEB-08` **New network** proposes a name, a subnet and the lowest port from 4242 that no other network on the device uses.
- `NEB-09` The dialog warns when another network uses the port, or when another program on the computer holds it.
- `NEB-10` **Create network** makes a CA valid for 10 years and this device's certificate, and accepts traffic only from members of the network.
- `NEB-11` The **Service** tab shows the owner, the expiry date and the inbound rule. A banner warns 30 days before the CA or this device's certificate ends, and after it has ended.

Running

- `NEB-12` **Run now** starts the tunnel while Newbound runs, and **Stop** stops it.
- `NEB-13` When the tunnel doesn't start, the page says why: no permission, the port is in use, or the engine stopped. The engine's output is under **Details**.
- `NEB-14` The page shows what this system needs before the tunnel can start: the `setcap` command on Linux, a `sudo` command on macOS, **Run as administrator** on Windows.
- `NEB-15` After a new engine is installed on Linux, the page says it needs its permission again.
- `NEB-16` **Start at boot** starts the network a few seconds after Newbound starts.
- `NEB-17` On a computer with systemd, **Installed as systemd service**, **Running (systemd)** and **Restart** control a system service for the network.
- `NEB-18` **A network stopped by itself** in **Alert settings**, under the bell (off by default), alerts you when a running network's engine stops without **Stop**.

Settings

- `NEB-19` **Save configuration** saves only when something changed (the tab row says **unsaved changes**). Ctrl+S or ⌘S saves, and Esc asks before it discards unsaved changes.
- `NEB-20` The **Lighthouses** tab adds, edits and removes lighthouses. The change applies when you save.
- `NEB-21` **this host is a lighthouse (publicly reachable)** shows the **public address (for phones)** field.
- `NEB-22` **Override the other tabs with raw YAML** saves the YAML you write as the network's configuration file. It stays on, and your YAML stays, after a reload or a **Sync mesh**.
- `NEB-23` On Linux with the ufw firewall on, the **Service** tab shows the two ufw rules that phones and members need, each with **Copy**.
- `NEB-24` When Newbound only listens on this computer (`localhost`), the **Service** tab says phones and members can't open its pages over the network.

Members

- `NEB-25` **Add member** signs a certificate for a connected peer and sends it. The peer joins, and **Sync mesh** runs.
- `NEB-26` **Add member** proposes the lowest free address. With no connected peers, it's disabled and a note links to **Peers**.
- `NEB-27` On a network with the members-only inbound rule, every Newbound member also gets the group `member`.
- `NEB-28` **Sync mesh** sends every member the addresses of all the others, the blocklist and the inbound rule. While it waits for a member that doesn't answer, it names that member, and it always ends with a message.
- `NEB-29` The members table shows each member's name, kind, address, groups, date added and expiry date. An expiry within 30 days is highlighted.
- `NEB-30` **Remove…** asks you to confirm, then blocks the certificate here and on every Newbound member, and lists it under removed members.

Phones

- `NEB-31` **Add a phone** makes the phone's key and certificate and shows a join code, blurred until **Show code**, with a countdown. It disappears after 10 minutes or when you close the dialog.
- `NEB-32` The join code can also be saved with **Download .nbjoin**, copied with **Copy link**, or saved for Mobile Nebula with **Download for Mobile Nebula**.
- `NEB-33` "The phone made its own key? Paste its public key" signs a key the phone made, and offers **Copy certificate** and **Copy CA**.
- `NEB-34` Without a lighthouse that has a public address, **Add a phone** refuses and offers a button to the tab that fixes it.
- `NEB-35` With unsaved changes, **Add a phone** asks you to save them first.
- `NEB-36` **Invite over home Wi-Fi** is shown disabled, with the reason.

Other devices

- `NEB-37` **Select Peer** at the top of the home makes the whole app work on a connected peer.
- `NEB-38` A peer without the Nebula app gets **Install on this peer**, and then **Reboot device**.
- `NEB-39` A network this device joined has no **Members** tab, and says that members are managed by the owner.
- `NEB-40` **Add member** refuses a peer that already has a different network with the same name, and changes nothing on it.
- `NEB-41` **Save configuration** keeps the members-only inbound rule and the blocklist of removed members.

## Your data

- Everything stays on your devices, in `runtime/nebula/` in the Newbound folder: the engine in `bin/`, and each network in `networks/<name>/`.
- The CA key is only on the device that created the network. Protect that folder: anyone with the CA key can add members to the network.
- The owner keeps a copy of each Newbound member's certificate and private key in `networks/<name>/members/`. Phone keys aren't kept: they exist only in the join code in your browser, and in any file you download from it.
- The app goes to the internet in two cases: to list Nebula releases on GitHub, and to download the release you choose. Everything else goes over the Newbound connection between your devices.
- The traffic of the network itself goes directly between members, encrypted by Nebula.

## What it doesn't do yet

- There's no way to delete a network or leave one from the app.
- Certificates can't be renewed. Before the CA ends (10 years for new networks), you need to make a new network.
- A removed member's certificate stays valid. The blocklist stops it, but a phone that already knows another phone's direct address may still reach it. Making a new network is the complete fix.
- Phones don't receive the blocklist.
- Changing **private ip address**, **private subnet** or **groups** on the **Service** tab doesn't change this device's certificate, which holds the real address and groups.
- With raw YAML on, your YAML is the configuration as it is: **Sync mesh** and **Remove…** keep their changes, but write them into the configuration only after you turn raw YAML off again.
- The inbound rule allows only ping (ICMP) and TCP. Other traffic, such as UDP, is blocked unless you write your own YAML.
- macOS has no background service: the tunnel runs in Terminal, or with Newbound running as root.
- **Invite over home Wi-Fi** waits for a decision about the platform. The design is in [INVITES.md](INVITES.md).

## If something goes wrong

| What you see | What to do |
|---|---|
| The tunnel didn't start: no permission | Use the command the page shows (Linux: `setcap`, then **Run now**). On Windows, start Newbound as administrator. |
| The tunnel didn't start: port in use | Choose another **port** on the **Service** tab, save, then press **Run now**. |
| It worked until you installed a new engine | On Linux, run the `setcap` command again. |
| "Could not reach api.github.com" | Paste a release URL and press **Install from URL**. |
| **Add member** is disabled | Connect the device in **Peers** first. |
| "Signed, but the peer could not join" | Check that the peer is connected and has the Nebula app, then add it again. |
| "… already has its own network called …" or "… is already in a different network called …" | That peer already has a network with this name. Create a network with another name on this device, then add the peer to it. |
| "Mesh synced with problems" | The message names the members it couldn't reach. Press **Sync mesh** again when they're online. |
| **Add a phone** says to add a lighthouse | Add a lighthouse with a public address, or mark this device as one and type its public address. Save, then try again. |
| A phone joins but can't open Newbound | Open "Firewall: ufw is on" on the **Service** tab and run both rules. If the page says Newbound only listens on this computer, set `http_address=0.0.0.0` in `config.properties` and restart Newbound. |
| The banner says the certificate ends soon | Make a new network and add the members again before that date. |
| A peer shows **Install on this peer**, but has the app | You may not be an admin on that peer. Its owner sets your groups in their **Security** app. |
