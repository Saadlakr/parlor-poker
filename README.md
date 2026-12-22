# Parlor poker

One small HTML file (named `poker.html`, or `index.html` if you prefer). Texas Hold'em for up to six, with a zero-dependency server for when you want a real host.

## Play tonight, no server

1. Double-click `poker.html`.
2. Type a name, click **Create a table**.
3. Send the 4-letter code to your friends. They open the same file, type the code, and join.

This works over the internet on its own (the browsers connect to each other through a free public handshake service). Nothing to install.

## Play with the server

1. Double-click `start-poker.bat` (or run `node server.js`).
2. Your browser opens `http://localhost:3000`.
3. Friends on the same Wi-Fi open the "On your network" address the server prints.

The server is one file with no dependencies, so it can also be deployed to any free Node host (Render, Railway, Fly, etc.) if you want an always-on address. It reads the port from `PORT`.

## Make it reachable from anywhere

Pick one:

- **One-click tunnel (easiest):** double-click `start-online.bat`. It starts the server and a free Cloudflare tunnel, then prints a public `https://….trycloudflare.com` link. Share that link: friends anywhere just open it. Keep both windows open while you play; the link changes each time you start it.
- **Deploy:** push this folder to Render/Railway/Fly as a Node app. Start command: `node server.js`. You get one permanent address.
- **No server at all:** share `poker.html` itself and have everyone open it (see above). Works on many networks, but some routers block the direct browser-to-browser connection, which is what the tunnel fixes.

## The game

- No-limit Texas Hold'em, blinds 10/20, 1,000 chips, rebuys between hands.
- The person who creates the table is the host: they deal, and the game logic lives in their browser, so keep that tab open.
- Dealer button rotates each hand. Side pots are handled when players are all-in.
