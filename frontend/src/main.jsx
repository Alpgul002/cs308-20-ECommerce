import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App.jsx";
import StoreErrorBoundary from "./StoreErrorBoundary.jsx";
import "./styles.css";

createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <StoreErrorBoundary>
      <App />
    </StoreErrorBoundary>
  </React.StrictMode>
);
