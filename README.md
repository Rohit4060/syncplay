\# SyncPlay 🎬



\*\*Watch together. Stay in sync.\*\*



SyncPlay is a real-time watch-together web application that allows friends to join a shared room and watch supported media together, with synchronized playback controls.



\## ✨ Features



\- \*\*Create and join rooms\*\* – Create a room and invite friends using a unique room ID.

\- \*\*Real-time synchronization\*\* – Play, pause, and seek actions are synchronized across room participants.

\- \*\*YouTube support\*\* – Search for videos and watch them together using the YouTube IFrame Player API.

\- \*\*Direct media playback\*\* – Supports direct video and audio URLs, including MP4, WebM, MP3 and other supported formats.

\- \*\*Instagram Reel embedding\*\* – Share eligible Reel embeds in a room. Playback controls are not synchronized.

\- \*\*Room isolation\*\* – Each room maintains its own media and playback state.

\- \*\*Late joining\*\* – New participants receive the current room playback state.

\- \*\*Reconnection recovery\*\* – Participants can reconnect and restore their room session.

\- \*\*Responsive interface\*\* – Clean, minimal white-and-pink design.



\## 🛠️ Tech Stack



\- HTML5

\- CSS3

\- JavaScript

\- Node.js

\- Express.js

\- Socket.IO

\- YouTube IFrame Player API

\- YouTube Data API v3



\## 🚀 Getting Started



\### Prerequisites



\- Node.js

\- npm

\- Git



\### 1. Clone the repository



```bash

git clone https://github.com/Rohit4060/syncplay.git

```



\### 2. Open the project folder



```bash

cd syncplay

```



\### 3. Install dependencies



```bash

npm install

```



\### 4. Configure environment variables



Create a `.env` file in the project root and configure the YouTube Data API key using the variable name expected by `src/config/config.js`.



Keep your API key private. Never commit your `.env` file.



\### 5. Start the development server



```bash

npm run dev

```



\### 6. Open SyncPlay



Visit:



```text

http://localhost:3000

```



Open another browser window or an Incognito window to test joining the same room.



\## 📂 Project Structure



```text

syncplay/

├── public/

│   ├── css/

│   │   └── style.css

│   ├── js/

│   │   ├── app.js

│   │   ├── mediaDetectionService.js

│   │   ├── instagramEmbedUtils.js

│   │   └── roomReconnectManager.js

│   └── index.html

├── src/

│   ├── config/

│   │   └── config.js

│   ├── services/

│   │   └── mediaDetectionService.js

│   └── sockets/

│       └── socket.js

├── test/

│   ├── mediaDetection.test.js

│   └── socket.test.js

├── server.js

├── package.json

└── README.md

```



\## 🧪 Running Tests



Run the automated test suite:



```bash

npm test

```



The tests cover media URL detection, room isolation, synchronized playback, late joining, Instagram Reel selection, and reconnection recovery.



\## ⚠️ Supported Media and Limitations



SyncPlay supports YouTube, direct media file URLs, and selected provider embeds.



Not every website URL can be played directly inside SyncPlay. Some providers restrict embedding or playback control because of browser security, DRM, authentication, licensing, or provider policies.



Instagram Reel embedding is supported, but synchronized Play, Pause, and Seek controls are not currently available for Instagram.



\## 🔮 Future Improvements



\- Explore additional official media provider integrations.

\- Improve mobile playback compatibility.

\- Investigate additional synchronized playback options.

\- Improve the overall watch-together experience.



\## 👨‍💻 Author



\*\*Rohit\*\*



GitHub: \[@Rohit4060](https://github.com/Rohit4060)



\---



If you find SyncPlay interesting, feel free to explore the repository and share your feedback!



⭐ If you like the project, consider giving it a star.

