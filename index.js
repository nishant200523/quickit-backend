const express = require("express");
const cookieParser = require("cookie-parser");
const cors = require("cors");
const dotenv = require("dotenv");
const connectDb = require("./config/dbConnect");
const bodyParser = require("body-parser");
const authRoute = require("./routes/authRoute");
const chatRoute = require("./routes/chatRoute");
const statusRoute = require("./routes/statusRoute");
const aiRoute = require("./routes/aiRoute");
const cryptoRoute = require("./routes/cryptoRoute");
const x3dhRoute = require("./routes/x3dhRoute");
const http = require("http");
const initializeSocket = require("./services/socketService");

dotenv.config();

const PORT = process.env.PORT;
const app = express();

const allowedOrigins = [
  process.env.FRONTEND_URL,
  "http://localhost:3000",
  "http://127.0.0.1:3000",
].filter(Boolean);

app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin) {
        return callback(null, true);
      }

      if (allowedOrigins.includes(origin)) {
        return callback(null, true);
      }

      return callback(new Error(`CORS not allowed for origin: ${origin}`));
    },
    credentials: true,
  })
);

//Middleware
app.use(express.json()); //parse body data
app.use(cookieParser()); //parse token on every request
app.use(bodyParser.urlencoded({ extended: true }));

//database connection
connectDb();

//create server
const server = http.createServer(app)

const io = initializeSocket(server)

//apply socket middleware before routes
app.use((req, res, next) => {
  req.io = io;
  req.socketUserMap = io.socketUserMap
  next();
})

//routes
app.use('/api/auth',authRoute)
app.use('/api/chats',chatRoute)
app.use('/api/status', statusRoute)
app.use('/api/ai', aiRoute)
app.use('/api/crypto', cryptoRoute)
app.use('/api/x3dh', x3dhRoute)

server.listen(PORT, () => {
  console.log(`server running on this port ${PORT}`)
})
