import React, { useEffect, useState } from "react";
import DiscoveryPage from "./DiscoveryPage.jsx";
import DealPage from "./DealPage.jsx";
import CardPage from "./CardPage.jsx";
import GeneralPage from "./GeneralPage.jsx";
import { Shell, Notice, Loading } from "./ui.jsx";
import "@/sales/embed";   // a look from inside the CRM carries its ticket (peek=1)
import { t } from "@/i18n";

// /discovery/<token>, /deal/<token>, /card/<token>, /agreement (vercel.json rewrites them to this page)
// /discovery/preview and /deal/preview: the page of a document sales has not saved yet. It is shown in a
// frame by the sales screens (pages/sales/SendUi.jsx PreviewDialog), which hand it what to show.
export default function ClientApp() {
  const [, kind, token] = window.location.pathname.split("/");
  if ((kind === "discovery" || kind === "deal") && token === "preview") return <Preview kind={kind} />;
  if (kind === "discovery" && token) return <DiscoveryPage token={token} />;
  if (kind === "deal" && token) return <DealPage token={token} />;
  if (kind === "card" && token) return <CardPage token={token} />;
  if (kind === "agreement") return <GeneralPage />;
  return <Shell><Notice title={t("הקישור אינו פעיל")} text={t("בדקו שהקישור הועתק במלואו, או פנו אלינו לקבלת קישור חדש.")} /></Shell>;
}

function Preview({ kind }) {
  const [view, setView] = useState(null);
  useEffect(() => {
    const onMsg = (e) => {
      if (e.origin !== window.location.origin || e.data?.source !== "pa-preview" || !e.data.view) return;
      setView({ ...e.data.view, preview: true });
    };
    window.addEventListener("message", onMsg);
    if (window.parent !== window) window.parent.postMessage({ source: "pa-preview", ready: true }, window.location.origin);
    return () => window.removeEventListener("message", onMsg);
  }, []);
  if (!view) return <Shell><Loading /></Shell>;
  return kind === "deal" ? <DealPage token="preview" initial={view} /> : <DiscoveryPage token="preview" initial={view} />;
}
