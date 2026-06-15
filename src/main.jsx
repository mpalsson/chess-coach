import React from "react";
import { createRoot } from "react-dom/client";
import ChessCoach from "./ChessCoach.jsx";

createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <ChessCoach />
  </React.StrictMode>
);
