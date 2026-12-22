"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  Bot,
  Loader2,
  Mic,
  MicOff,
  Send,
  ShoppingBag,
  Sparkles,
  User as UserIcon,
  X,
} from "lucide-react";
import {
  ApiError,
  cancelOrder,
  confirmOrder,
  getCart,
  getOrder,
  streamChat,
} from "@/lib/api";
import { STARTER_PROMPTS } from "@/lib/constants";
import type { Cart, Order, PendingConfirmation, ToolTrace } from "@/lib/types";
import { useAuth } from "@/components/AuthProvider";
import { CartPanel } from "@/components/CartPanel";
import { Navbar } from "@/components/Navbar";
import { OrderPreviewCard } from "@/components/OrderPreviewCard";
import { OrderTrackingPanel } from "@/components/OrderTrackingPanel";
import { ToolCallDrawer } from "@/components/ToolCallDrawer";

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  toolCalls: ToolTrace[];
  pending?: boolean;
}

interface SpeechRecognitionAlternative {
  transcript: string;
}

interface SpeechRecognitionResult extends ArrayLike<SpeechRecognitionAlternative> {
  isFinal: boolean;
}

interface SpeechRecognitionResultEvent extends Event {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResult>;
}

interface SpeechRecognitionErrorEvent extends Event {
  error: string;
}

interface BrowserSpeechRecognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: SpeechRecognitionResultEvent) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}

interface SpeechRecognitionWindow extends Window {
  SpeechRecognition?: new () => BrowserSpeechRecognition;
  webkitSpeechRecognition?: new () => BrowserSpeechRecognition;
}

export default function ChatPage() {
  const router = useRouter();
  const { token, hydrated, profile } = useAuth();

  const [sessionId, setSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [speechError, setSpeechError] = useState<string | null>(null);
  const [activeToolName, setActiveToolName] = useState<string | null>(null);

  const [cart, setCart] = useState<Cart | null>(null);
  const [pendingConfirmation, setPendingConfirmation] = useState<PendingConfirmation | null>(null);
  const [activeOrder, setActiveOrder] = useState<Order | null>(null);

  const [confirming, setConfirming] = useState(false);
  const [refreshingOrder, setRefreshingOrder] = useState(false);
  const [cancellingOrder, setCancellingOrder] = useState(false);

  const [errorBanner, setErrorBanner] = useState<{
    message: string;
    isRateLimit?: boolean;
    retryAfter?: number | null;
  } | null>(null);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);

  const bottomRef = useRef<HTMLDivElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);

  useEffect(() => {
    if (!hydrated) return;
    if (!token) {
      router.replace("/login");
      return;
    }
    getCart(token)
      .then((c) => setCart(c))
      .catch(() => {
        // Ignore initial empty cart fetch issues
      });
  }, [hydrated, token, router]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, streaming, activeToolName]);

  useEffect(
    () => () => {
      const recognition = recognitionRef.current;
      if (recognition) {
        recognition.onresult = null;
        recognition.onerror = null;
        recognition.onend = null;
        recognition.stop();
      }
    },
    []
  );

  const toggleVoiceInput = useCallback(() => {
    setSpeechError(null);
    if (recognitionRef.current) {
      recognitionRef.current.stop();
      return;
    }

    const speechWindow = window as SpeechRecognitionWindow;
    const Recognition = speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition;
    if (!Recognition) {
      setSpeechError("Voice input is not supported in this browser. Try Chrome or Edge.");
      return;
    }

    const recognition = new Recognition();
    recognition.lang = navigator.language || "en-IN";
    recognition.continuous = false;
    recognition.interimResults = true;
    recognition.onresult = (event) => {
      const transcript = Array.from(event.results)
        .slice(event.resultIndex)
        .filter((result) => result.isFinal)
        .map((result) => result[0]?.transcript.trim() ?? "")
        .filter(Boolean)
        .join(" ");
      if (transcript) {
        setInput((current) => [current.trim(), transcript].filter(Boolean).join(" "));
      }
    };
    recognition.onerror = (event) => {
      if (event.error === "aborted") return;
      setSpeechError(
        event.error === "not-allowed" || event.error === "service-not-allowed"
          ? "Microphone access was blocked. Allow it in your browser settings to use voice input."
          : event.error === "no-speech"
            ? "No speech was detected. Try again."
            : `Voice input failed (${event.error}). Please try again.`
      );
    };
    recognition.onend = () => {
      if (recognitionRef.current === recognition) {
        recognitionRef.current = null;
      }
      setIsListening(false);
    };

    recognitionRef.current = recognition;
    setIsListening(true);
    try {
      recognition.start();
    } catch (error) {
      recognitionRef.current = null;
      setIsListening(false);
      setSpeechError(
        error instanceof Error ? `Unable to start voice input: ${error.message}` : "Unable to start voice input."
      );
    }
  }, []);

  const sendMessage = useCallback(
    async (rawText: string) => {
      const text = rawText.trim();
      if (!text || streaming) return;

      setErrorBanner(null);
      setInput("");
      setStreaming(true);
      setActiveToolName(null);

      const userMsgId = `u-${Date.now()}`;
      const assistantMsgId = `a-${Date.now() + 1}`;

      setMessages((prev) => [
        ...prev,
        { id: userMsgId, role: "user", content: text, toolCalls: [] },
        { id: assistantMsgId, role: "assistant", content: "", toolCalls: [], pending: true },
      ]);

      const controller = new AbortController();
      abortRef.current = controller;

      try {
        await streamChat(
          { message: text, session_id: sessionId },
          {
            onToolCall: (data) => {
              setActiveToolName(data.tool_name);
            },
            onToolResult: (trace) => {
              setActiveToolName(null);
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantMsgId ? { ...m, toolCalls: [...m.toolCalls, trace] } : m
                )
              );
            },
            onCartUpdate: (updatedCart) => {
              setCart(updatedCart);
            },
            onToken: (chunk) => {
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantMsgId
                    ? { ...m, content: m.content + chunk, pending: false }
                    : m
                )
              );
            },
            onDone: (payload) => {
              setSessionId(payload.session_id);
              if (payload.cart !== undefined) setCart(payload.cart);
              setPendingConfirmation(payload.pending_confirmation ?? null);
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantMsgId
                    ? {
                        ...m,
                        content: payload.reply || m.content,
                        toolCalls:
                          payload.tool_calls?.length > 0 ? payload.tool_calls : m.toolCalls,
                        pending: false,
                      }
                    : m
                )
              );
            },
            onError: (err) => {
              const isRateLimit = err.code === "rate_limited";
              setErrorBanner({
                message: err.message,
                isRateLimit,
                retryAfter: err.retry_after ?? null,
              });
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantMsgId
                    ? {
                        ...m,
                        content: isRateLimit
                          ? "Rate limit reached — please wait a moment and try again."
                          : `Sorry, something went wrong: ${err.message}`,
                        pending: false,
                      }
                    : m
                )
              );
            },
          },
          controller.signal
        );
      } catch (err) {
        if ((err as Error).name !== "AbortError") {
          setErrorBanner({
            message: err instanceof Error ? err.message : "Network error while streaming.",
          });
        }
      } finally {
        setActiveToolName(null);
        setStreaming(false);
        abortRef.current = null;
      }
    },
    [sessionId, streaming]
  );

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void sendMessage(input);
  };

  const handleConfirmOrder = async (opts: {
    budgetAcknowledged: boolean;
    highValueConfirmed: boolean;
  }) => {
    if (!sessionId || !pendingConfirmation) return;
    setErrorBanner(null);
    setConfirming(true);
    try {
      const res = await confirmOrder({
        session_id: sessionId,
        confirmation_id: pendingConfirmation.confirmation_id,
        budget_acknowledged: opts.budgetAcknowledged,
        high_value_confirmed: opts.highValueConfirmed,
      });
      setActiveOrder(res.order);
      setCart(res.cart);
      setPendingConfirmation(null);
      setMessages((prev) => [
        ...prev,
        {
          id: `sys-${Date.now()}`,
          role: "assistant",
          content: `Order #${res.order.order_id.slice(0, 8)} placed! Total: ₹${res.order.total.toFixed(2)} (status: ${res.order.status}).`,
          toolCalls: res.tool_calls || [],
        },
      ]);
      setMobileDrawerOpen(true);
    } catch (err) {
      setErrorBanner({
        message: err instanceof ApiError ? err.message : "Failed to confirm order.",
        isRateLimit: err instanceof ApiError && err.status === 429,
        retryAfter: err instanceof ApiError ? err.retryAfter : null,
      });
    } finally {
      setConfirming(false);
    }
  };

  const handleRefreshOrder = async () => {
    if (!activeOrder) return;
    setRefreshingOrder(true);
    try {
      const latest = await getOrder(activeOrder.order_id);
      setActiveOrder(latest);
    } catch (err) {
      setErrorBanner({
        message: err instanceof ApiError ? err.message : "Failed to refresh order status.",
      });
    } finally {
      setRefreshingOrder(false);
    }
  };

  const handleCancelOrder = async () => {
    if (!activeOrder) return;
    setCancellingOrder(true);
    try {
      const updated = await cancelOrder(activeOrder.order_id);
      setActiveOrder(updated);
    } catch (err) {
      setErrorBanner({
        message: err instanceof ApiError ? err.message : "Unable to cancel order.",
      });
    } finally {
      setCancellingOrder(false);
    }
  };

  const cartItemCount = cart?.items?.reduce((sum, i) => sum + i.quantity, 0) ?? 0;

  const sidebarContent = (
    <div className="space-y-4">
      <CartPanel cart={cart} />
      {pendingConfirmation && (
        <OrderPreviewCard
          preview={pendingConfirmation}
          submitting={confirming}
          onConfirm={handleConfirmOrder}
        />
      )}
      {activeOrder && (
        <OrderTrackingPanel
          order={activeOrder}
          refreshing={refreshingOrder}
          cancelling={cancellingOrder}
          onRefresh={handleRefreshOrder}
          onCancel={handleCancelOrder}
        />
      )}
    </div>
  );

  return (
    <div className="flex min-h-screen flex-col">
      <Navbar
        rightSlot={
          <button
            type="button"
            onClick={() => setMobileDrawerOpen(true)}
            className="relative flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 lg:hidden dark:border-slate-700 dark:text-slate-200"
          >
            <ShoppingBag className="h-3.5 w-3.5 text-brand-500" />
            <span>Cart</span>
            {(cartItemCount > 0 || pendingConfirmation) && (
              <span className="flex h-4 min-w-[16px] items-center justify-center rounded-full bg-brand-600 px-1 text-[10px] font-bold text-white">
                {pendingConfirmation ? "!" : cartItemCount}
              </span>
            )}
          </button>
        }
      />

      <main className="mx-auto grid w-full max-w-7xl flex-1 grid-cols-1 gap-4 px-4 py-4 lg:grid-cols-[1fr_340px]">
        {/* Chat Column */}
        <section className="flex min-h-[calc(100vh-5.5rem)] flex-col overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
          {profile && (
            <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-100 bg-slate-50/70 px-4 py-2 text-[11px] text-slate-600 dark:border-slate-800 dark:bg-slate-950/50 dark:text-slate-300">
              <span className="font-medium text-slate-500 dark:text-slate-400">Guardrails:</span>
              {profile.city && (
                <span className="rounded-full bg-white px-2 py-0.5 shadow-sm dark:bg-slate-800">
                  {profile.city}
                </span>
              )}
              {profile.diet && (
                <span className="rounded-full bg-emerald-50 px-2 py-0.5 font-medium capitalize text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                  {profile.diet}
                </span>
              )}
              {profile.allergens?.map((a) => (
                <span
                  key={a}
                  className="rounded-full bg-red-50 px-2 py-0.5 font-medium capitalize text-red-700 dark:bg-red-950/60 dark:text-red-300"
                >
                  no {a.replace("_", " ")}
                </span>
              ))}
              {profile.budget != null && (
                <span className="rounded-full bg-amber-50 px-2 py-0.5 font-medium text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                  ≤ ₹{profile.budget}
                </span>
              )}
            </div>
          )}

          {errorBanner && (
            <div
              className={`mx-4 mt-3 flex items-start justify-between gap-2 rounded-xl border px-3 py-2.5 text-xs ${
                errorBanner.isRateLimit
                  ? "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200"
                  : "border-red-200 bg-red-50 text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
              }`}
            >
              <div className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <div>
                  <p className="font-semibold">
                    {errorBanner.isRateLimit ? "Rate Limit Reached (HTTP 429)" : "Notice"}
                  </p>
                  <p>
                    {errorBanner.message}
                    {errorBanner.retryAfter != null
                      ? ` Retry after ${errorBanner.retryAfter}s.`
                      : ""}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setErrorBanner(null)}
                className="rounded p-0.5 opacity-70 hover:opacity-100"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          <div className="flex-1 space-y-4 overflow-y-auto px-4 py-5">
            {messages.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center py-8 text-center">
                <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-brand-500 to-amber-500 text-white shadow-sm">
                  <Sparkles className="h-6 w-6" />
                </div>
                <h1 className="text-lg font-bold tracking-tight text-slate-900 dark:text-white">
                  What are you craving today?
                </h1>
                <p className="mt-1 max-w-md text-xs text-slate-500 dark:text-slate-400">
                  Genie searches restaurants, enforces your diet and allergen safety rules,
                  and always asks before placing an order.
                </p>
                <div className="mt-5 flex max-w-lg flex-wrap justify-center gap-2">
                  {STARTER_PROMPTS.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      onClick={() => void sendMessage(prompt)}
                      className="rounded-full border border-slate-200 bg-slate-50 px-3.5 py-1.5 text-xs font-medium text-slate-700 transition hover:border-brand-400 hover:bg-brand-50 hover:text-brand-700 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-200 dark:hover:border-brand-600 dark:hover:bg-brand-950/50"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              messages.map((msg) => (
                <div
                  key={msg.id}
                  className={`flex gap-3 ${msg.role === "user" ? "justify-end" : "justify-start"}`}
                >
                  {msg.role === "assistant" && (
                    <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-brand-100 text-brand-700 dark:bg-brand-950 dark:text-brand-300">
                      <Bot className="h-4 w-4" />
                    </span>
                  )}

                  <div className={`max-w-[82%] ${msg.role === "user" ? "order-1" : ""}`}>
                    <div
                      className={`rounded-2xl px-4 py-2.5 text-sm leading-relaxed whitespace-pre-wrap ${
                        msg.role === "user"
                          ? "bg-brand-600 text-white"
                          : "border border-slate-200 bg-slate-50 text-slate-800 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100"
                      }`}
                    >
                      {msg.pending && !msg.content ? (
                        <div className="space-y-1.5 py-1">
                          <div className="shimmer-line h-3 w-48 animate-shimmer rounded" />
                          <div className="shimmer-line h-3 w-32 animate-shimmer rounded" />
                        </div>
                      ) : (
                        msg.content
                      )}
                    </div>

                    {msg.role === "assistant" && <ToolCallDrawer traces={msg.toolCalls} />}
                  </div>

                  {msg.role === "user" && (
                    <span className="order-2 mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                      <UserIcon className="h-4 w-4" />
                    </span>
                  )}
                </div>
              ))
            )}

            {streaming && activeToolName && (
              <div className="flex items-center gap-2 pl-10 text-xs text-slate-500 dark:text-slate-400">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-brand-500" />
                <span>
                  Running <code className="font-mono font-semibold">{activeToolName}</code>...
                </span>
              </div>
            )}
            <div ref={bottomRef} />
          </div>

          <form
            onSubmit={handleSubmit}
            className="border-t border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                disabled={streaming}
                placeholder="Ask Genie for restaurants, menus, cart edits, or order preview..."
                className="flex-1 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-sm text-slate-900 outline-none transition focus:border-brand-500 focus:bg-white focus:ring-2 focus:ring-brand-500/20 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-white dark:focus:bg-slate-900"
              />
              <button
                type="button"
                onClick={toggleVoiceInput}
                disabled={streaming}
                aria-label={isListening ? "Stop voice input" : "Start voice input"}
                aria-pressed={isListening}
                title="Voice input uses your browser's speech recognition. The microphone is off until you start it."
                className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border transition disabled:opacity-50 ${
                  isListening
                    ? "border-red-300 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-950/50 dark:text-red-300"
                    : "border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                }`}
              >
                {isListening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
              </button>
              <button
                type="submit"
                disabled={streaming || isListening || !input.trim()}
                aria-label="Send message"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-brand-600 text-white shadow-sm transition hover:bg-brand-700 disabled:opacity-50"
              >
                {streaming ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Send className="h-4 w-4" />
                )}
              </button>
            </div>
            <p className="mt-1.5 text-[10px] text-slate-500 dark:text-slate-400">
              Voice input uses your browser&apos;s speech recognition. Review the transcript before sending.
            </p>
            {speechError && (
              <p role="alert" className="mt-1 text-xs text-red-600 dark:text-red-400">
                {speechError}
              </p>
            )}
            {isListening && (
              <p role="status" className="mt-1 text-xs text-brand-700 dark:text-brand-300">
                Listening… Select the microphone again when you&apos;re done.
              </p>
            )}
          </form>
        </section>

        {/* Desktop Sidebar */}
        <aside className="hidden lg:block">{sidebarContent}</aside>
      </main>

      {/* Mobile Slide-Over Drawer */}
      {mobileDrawerOpen && (
        <div className="fixed inset-0 z-40 flex justify-end lg:hidden">
          <div
            className="fixed inset-0 bg-slate-950/50 backdrop-blur-xs"
            onClick={() => setMobileDrawerOpen(false)}
          />
          <div className="relative z-50 flex h-full w-full max-w-sm flex-col overflow-y-auto bg-slate-50 p-4 shadow-2xl dark:bg-slate-950">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Cart &amp; Orders
              </h2>
              <button
                type="button"
                onClick={() => setMobileDrawerOpen(false)}
                className="rounded-lg border border-slate-200 p-1.5 text-slate-600 dark:border-slate-700 dark:text-slate-300"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            {sidebarContent}
          </div>
        </div>
      )}
    </div>
  );
}
