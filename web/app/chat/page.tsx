"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  Loader2,
  Mic,
  MicOff,
  RotateCcw,
  Send,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Square,
  User as UserIcon,
  X,
} from "lucide-react";
import {
  ApiError,
  cancelOrder,
  confirmOrder,
  getCart,
  getChatTrace,
  getOrder,
  isAbortError,
  patchChatMetadata,
  readUserCache,
  removeUserCache,
  streamChat,
  writeUserCache,
} from "@/lib/api";
import { STARTER_PROMPTS } from "@/lib/constants";
import type {
  CachedChatState,
  Cart,
  ChatMessage,
  ChatTrace,
  MetadataPatchPayload,
  MetadataPatchResponse,
  Order,
  OrderingContext,
  PendingConfirmation,
  SmartMetadata,
} from "@/lib/types";
import { useAuth } from "@/components/AuthProvider";
import { CartPanel } from "@/components/CartPanel";
import { Navbar } from "@/components/Navbar";
import { OrderPreviewCard } from "@/components/OrderPreviewCard";
import { OrderTrackingPanel } from "@/components/OrderTrackingPanel";
import { SafetyDemoPanel } from "@/components/SafetyDemoPanel";
import { SmartMetadataInspector } from "@/components/SmartMetadataInspector";
import { ToolCallDrawer } from "@/components/ToolCallDrawer";
import { TraceViewerPanel } from "@/components/TraceViewerPanel";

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

function ChatWorkspace() {
  const {
    token,
    userId,
    email,
    fullName,
    memberKey,
    profile,
    setProfile,
    createRequestController,
  } = useAuth();

  const [sessionId, setSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [speechError, setSpeechError] = useState<string | null>(null);
  const [activeToolName, setActiveToolName] = useState<string | null>(null);
  const [statusText, setStatusText] = useState<string | null>(null);
  const [streamingMsgId, setStreamingMsgId] = useState<string | null>(null);

  const [cart, setCart] = useState<Cart | null>(null);
  const [pendingConfirmation, setPendingConfirmation] = useState<PendingConfirmation | null>(null);
  const [activeOrder, setActiveOrder] = useState<Order | null>(null);
  const [orderingContext, setOrderingContext] = useState<OrderingContext | null>(null);
  const [metadata, setMetadata] = useState<SmartMetadata | null>(null);
  const [metadataSyncedNotice, setMetadataSyncedNotice] = useState(false);
  const [latestTrace, setLatestTrace] = useState<ChatTrace | null>(null);
  const [activeSidePanel, setActiveSidePanel] = useState<"inspector" | "safety" | "trace" | null>("inspector");
  const [profileUpdatedToast, setProfileUpdatedToast] = useState(false);
  const [cacheLoaded, setCacheLoaded] = useState(false);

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
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const isNearBottomRef = useRef(true);
  const abortRef = useRef<AbortController | null>(null);
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
      abortRef.current = null;
      const recognition = recognitionRef.current;
      if (recognition) {
        recognition.onresult = null;
        recognition.onerror = null;
        recognition.onend = null;
        recognition.stop();
      }
    };
  }, []);

  // Load strictly member-scoped cache and refresh live cart/active order from backend.
  useEffect(() => {
    if (!token || !memberKey) return;

    const cachedChat = readUserCache<CachedChatState>(memberKey, "chat");
    if (cachedChat) {
      setSessionId(cachedChat.sessionId ?? null);
      setMessages(Array.isArray(cachedChat.messages) ? cachedChat.messages : []);
      setPendingConfirmation(cachedChat.pendingConfirmation ?? null);
      setOrderingContext(cachedChat.orderingContext ?? null);
      if (cachedChat.sessionId) {
        const cachedMeta = readUserCache<SmartMetadata>(
          memberKey,
          `metadata:${cachedChat.sessionId}`
        );
        if (cachedMeta) setMetadata(cachedMeta);
        const cachedTrace = readUserCache<ChatTrace>(
          memberKey,
          `trace:${cachedChat.sessionId}`
        );
        if (cachedTrace) setLatestTrace(cachedTrace);
      }
    }

    const cachedCart = readUserCache<Cart>(memberKey, "cart");
    if (cachedCart && (!cachedCart.user_id || !userId || cachedCart.user_id === userId)) {
      setCart(cachedCart);
    }
    setCacheLoaded(true);

    const { controller: cartCtrl, cleanup: cleanupCart } = createRequestController();
    getCart(token, cartCtrl.signal)
      .then((freshCart) => {
        if (cartCtrl.signal.aborted || !mountedRef.current) return;
        if (freshCart.user_id && userId && freshCart.user_id !== userId) return;
        setCart(freshCart);
        writeUserCache(memberKey, "cart", freshCart);
      })
      .catch((err) => {
        if (isAbortError(err)) return;
        // Ignore initial empty cart fetch issues; 401 handled globally
      })
      .finally(cleanupCart);

    let cleanupOrder: (() => void) | undefined;
    let orderCtrl: AbortController | undefined;
    if (cachedChat?.activeOrderId) {
      const created = createRequestController();
      orderCtrl = created.controller;
      cleanupOrder = created.cleanup;
      getOrder(cachedChat.activeOrderId, token, orderCtrl.signal)
        .then((freshOrder) => {
          if (orderCtrl?.signal.aborted || !mountedRef.current) return;
          if (freshOrder.user_id && userId && freshOrder.user_id !== userId) return;
          setActiveOrder(freshOrder);
        })
        .catch((err) => {
          if (isAbortError(err)) return;
          setActiveOrder(null);
        })
        .finally(() => cleanupOrder?.());
    }

    let cleanupTrace: (() => void) | undefined;
    let traceCtrl: AbortController | undefined;
    if (cachedChat?.sessionId) {
      const created = createRequestController();
      traceCtrl = created.controller;
      cleanupTrace = created.cleanup;
      getChatTrace(cachedChat.sessionId, token, traceCtrl.signal)
        .then((res) => {
          if (traceCtrl?.signal.aborted || !mountedRef.current) return;
          if (res.trace) {
            setLatestTrace(res.trace);
            writeUserCache(memberKey, `trace:${cachedChat.sessionId}`, res.trace);
          } else {
            setLatestTrace(null);
            removeUserCache(memberKey, `trace:${cachedChat.sessionId}`);
          }
        })
        .catch(() => {
          // Silent — in-memory trace may be absent after cold start.
        })
        .finally(() => cleanupTrace?.());
    }

    return () => {
      cartCtrl.abort();
      cleanupCart();
      orderCtrl?.abort();
      cleanupOrder?.();
      traceCtrl?.abort();
      cleanupTrace?.();
    };
  }, [token, memberKey, userId, createRequestController]);

  // Persist chat history strictly under the current member's unique key.
  useEffect(() => {
    if (!cacheLoaded || !memberKey || !token) return;
    const payload: CachedChatState = {
      sessionId,
      messages: messages.map((m) => (m.pending ? { ...m, pending: false } : m)),
      pendingConfirmation,
      activeOrderId: activeOrder?.order_id ?? null,
      orderingContext,
    };
    writeUserCache(memberKey, "chat", payload);
  }, [cacheLoaded, memberKey, token, sessionId, messages, pendingConfirmation, activeOrder, orderingContext]);

  const handleMessagesScroll = useCallback(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    isNearBottomRef.current = distanceFromBottom < 120;
  }, []);

  useEffect(() => {
    if (!isNearBottomRef.current) return;
    bottomRef.current?.scrollIntoView({ behavior: streaming ? "auto" : "smooth" });
  }, [messages, streaming, statusText, activeToolName]);

  const stopGenerating = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setStreaming(false);
    setActiveToolName(null);
    setStatusText(null);
    setStreamingMsgId(null);
    setMessages((prev) =>
      prev.map((m) => (m.pending ? { ...m, pending: false } : m))
    );
  }, []);

  const handleNewChat = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setStreaming(false);
    setActiveToolName(null);
    setStatusText(null);
    setStreamingMsgId(null);
    setSessionId(null);
    setMessages([]);
    setPendingConfirmation(null);
    setOrderingContext(null);
    setMetadata(null);
    setMetadataSyncedNotice(false);
    setLatestTrace(null);
    setProfileUpdatedToast(false);
    setErrorBanner(null);
    if (memberKey) {
      if (sessionId) {
        removeUserCache(memberKey, `metadata:${sessionId}`);
        removeUserCache(memberKey, `trace:${sessionId}`);
      }
      removeUserCache(memberKey, "chat");
    }
  }, [memberKey, sessionId]);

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
        error instanceof Error
          ? `Unable to start voice input: ${error.message}`
          : "Unable to start voice input."
      );
    }
  }, []);

  const sendMessage = useCallback(
    async (rawText: string) => {
      const text = rawText.trim();
      if (!text || streaming || !token || !memberKey) return;

      setErrorBanner(null);
      setInput("");
      setStreaming(true);
      setActiveToolName(null);
      setStatusText("Thinking...");
      isNearBottomRef.current = true;

      const userMsgId = `u-${Date.now()}`;
      const assistantMsgId = `a-${Date.now() + 1}`;
      setStreamingMsgId(assistantMsgId);

      setMessages((prev) => [
        ...prev,
        { id: userMsgId, role: "user", content: text, toolCalls: [] },
        { id: assistantMsgId, role: "assistant", content: "", toolCalls: [], pending: true },
      ]);

      const { controller, cleanup } = createRequestController();
      abortRef.current = controller;

      try {
        await streamChat(
          { message: text, session_id: sessionId },
          {
            onStatus: (data) => {
              if (controller.signal.aborted || !mountedRef.current) return;
              if (data?.message) setStatusText(data.message);
            },
            onMetadata: (freshMeta) => {
              if (controller.signal.aborted || !mountedRef.current) return;
              setMetadata((prev) => {
                if (
                  freshMeta.session_synced_from_profile &&
                  prev &&
                  prev.conversation_context.revision > 0 &&
                  freshMeta.conversation_context.revision === 1
                ) {
                  setMetadataSyncedNotice(true);
                } else if (!freshMeta.session_synced_from_profile) {
                  setMetadataSyncedNotice(false);
                }
                return freshMeta;
              });
              const metaSid = freshMeta.conversation_context?.conversation_session_id || sessionId;
              if (metaSid) {
                writeUserCache(memberKey, `metadata:${metaSid}`, freshMeta);
              }
            },
            onTraceStart: (data) => {
              if (controller.signal.aborted || !mountedRef.current) return;
              setLatestTrace({
                trace_id: data.trace_id,
                request_id: data.request_id,
                session_id: data.session_id,
                user_message_summary: data.user_message_summary,
                started_at: data.timestamp,
                completed_at: null,
                total_duration_ms: 0,
                metadata_summary: data.metadata_summary,
                decisions: [],
                tool_calls: [],
                safety_checks: [],
                recommendations: [],
                next_seq: data.seq,
                tool_sequence: 0,
              });
            },
            onDecision: (decision) => {
              if (controller.signal.aborted || !mountedRef.current) return;
              setLatestTrace((prev) =>
                prev && prev.trace_id === decision.trace_id
                  ? { ...prev, decisions: [...prev.decisions, decision] }
                  : prev
              );
            },
            onToolStart: (toolStart) => {
              if (controller.signal.aborted || !mountedRef.current) return;
              setLatestTrace((prev) => {
                if (!prev || prev.trace_id !== toolStart.trace_id) return prev;
                if (prev.tool_calls.some((t) => t.sequence === toolStart.sequence)) return prev;
                return { ...prev, tool_calls: [...prev.tool_calls, toolStart] };
              });
            },
            onSafetyCheck: (chk) => {
              if (controller.signal.aborted || !mountedRef.current) return;
              setLatestTrace((prev) =>
                prev && prev.trace_id === chk.trace_id
                  ? { ...prev, safety_checks: [...prev.safety_checks, chk] }
                  : prev
              );
            },
            onRecommendation: (rec) => {
              if (controller.signal.aborted || !mountedRef.current) return;
              setLatestTrace((prev) =>
                prev && prev.trace_id === rec.trace_id
                  ? { ...prev, recommendations: [...prev.recommendations, rec] }
                  : prev
              );
            },
            onTraceComplete: (payload) => {
              if (controller.signal.aborted || !mountedRef.current) return;
              setLatestTrace(payload.trace);
              writeUserCache(memberKey, `trace:${payload.trace.session_id}`, payload.trace);
            },
            onToolCall: (data) => {
              if (controller.signal.aborted || !mountedRef.current) return;
              setActiveToolName(data.tool_name);
            },
            onToolResult: (trace) => {
              if (controller.signal.aborted || !mountedRef.current) return;
              setActiveToolName(null);
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantMsgId ? { ...m, toolCalls: [...m.toolCalls, trace] } : m
                )
              );
            },
            onCartUpdate: (updatedCart) => {
              if (controller.signal.aborted || !mountedRef.current) return;
              if (updatedCart.user_id && userId && updatedCart.user_id !== userId) return;
              setCart(updatedCart);
              writeUserCache(memberKey, "cart", updatedCart);
            },
            onProfileUpdate: (updatedProfile) => {
              if (controller.signal.aborted || !mountedRef.current) return;
              const syncedProfile = userId ? { ...updatedProfile, user_id: userId } : updatedProfile;
              setProfile(syncedProfile);
              writeUserCache(memberKey, "profile", syncedProfile);
              setProfileUpdatedToast(true);
            },
            onToken: (chunk) => {
              if (controller.signal.aborted || !mountedRef.current) return;
              if (chunk) setStatusText(null);
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantMsgId
                    ? { ...m, content: m.content + chunk, pending: false }
                    : m
                )
              );
            },
            onDone: (payload) => {
              if (controller.signal.aborted || !mountedRef.current) return;
              setStatusText(null);
              setSessionId(payload.session_id);
              if (payload.cart !== undefined && payload.cart !== null) {
                if (!payload.cart.user_id || !userId || payload.cart.user_id === userId) {
                  setCart(payload.cart);
                  writeUserCache(memberKey, "cart", payload.cart);
                }
              }
              setPendingConfirmation(payload.pending_confirmation ?? null);
              if (payload.ordering_context !== undefined) {
                setOrderingContext(payload.ordering_context ?? null);
              }
              if (payload.metadata) {
                setMetadata(payload.metadata);
                writeUserCache(memberKey, `metadata:${payload.session_id}`, payload.metadata);
              }
              if (payload.trace) {
                setLatestTrace(payload.trace);
                writeUserCache(memberKey, `trace:${payload.session_id}`, payload.trace);
              }
              if (payload.profile_updated && payload.updated_profile) {
                const syncedProfile = userId
                  ? { ...payload.updated_profile, user_id: userId }
                  : payload.updated_profile;
                setProfile(syncedProfile);
                writeUserCache(memberKey, "profile", syncedProfile);
                setProfileUpdatedToast(true);
              }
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
              if (controller.signal.aborted || !mountedRef.current) return;
              setStatusText(null);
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
          controller.signal,
          token
        );
      } catch (err) {
        if (!isAbortError(err) && mountedRef.current) {
          setErrorBanner({
            message: err instanceof Error ? err.message : "Network error while streaming.",
          });
        }
      } finally {
        cleanup();
        if (abortRef.current === controller) {
          abortRef.current = null;
        }
        if (mountedRef.current) {
          setActiveToolName(null);
          setStatusText(null);
          setStreamingMsgId(null);
          setStreaming(false);
          setMessages((prev) =>
            prev.map((m) => (m.id === assistantMsgId && m.pending ? { ...m, pending: false } : m))
          );
        }
      }
    },
    [sessionId, streaming, token, memberKey, userId, setProfile, createRequestController]
  );

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void sendMessage(input);
  };

  const handleConfirmOrder = async (opts: {
    budgetAcknowledged: boolean;
    highValueConfirmed: boolean;
  }) => {
    if (!sessionId || !pendingConfirmation || !token || !memberKey) return;
    setErrorBanner(null);
    setConfirming(true);
    const { controller, cleanup } = createRequestController();
    try {
      const res = await confirmOrder(
        {
          session_id: sessionId,
          confirmation_id: pendingConfirmation.confirmation_id,
          budget_acknowledged: opts.budgetAcknowledged,
          high_value_confirmed: opts.highValueConfirmed,
        },
        token,
        controller.signal
      );
      if (controller.signal.aborted || !mountedRef.current) return;
      setActiveOrder(res.order);
      setCart(res.cart);
      writeUserCache(memberKey, "cart", res.cart);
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
      if (isAbortError(err) || !mountedRef.current) return;
      setErrorBanner({
        message: err instanceof ApiError ? err.message : "Failed to confirm order.",
        isRateLimit: err instanceof ApiError && err.status === 429,
        retryAfter: err instanceof ApiError ? err.retryAfter : null,
      });
    } finally {
      cleanup();
      if (mountedRef.current) setConfirming(false);
    }
  };

  const handleRefreshOrder = async () => {
    if (!activeOrder || !token) return;
    setRefreshingOrder(true);
    const { controller, cleanup } = createRequestController();
    try {
      const latest = await getOrder(activeOrder.order_id, token, controller.signal);
      if (controller.signal.aborted || !mountedRef.current) return;
      setActiveOrder(latest);
    } catch (err) {
      if (isAbortError(err) || !mountedRef.current) return;
      setErrorBanner({
        message: err instanceof ApiError ? err.message : "Failed to refresh order status.",
      });
    } finally {
      cleanup();
      if (mountedRef.current) setRefreshingOrder(false);
    }
  };

  const handleCancelOrder = async () => {
    if (!activeOrder || !token) return;
    setCancellingOrder(true);
    const { controller, cleanup } = createRequestController();
    try {
      const updated = await cancelOrder(activeOrder.order_id, undefined, token, controller.signal);
      if (controller.signal.aborted || !mountedRef.current) return;
      setActiveOrder(updated);
    } catch (err) {
      if (isAbortError(err) || !mountedRef.current) return;
      setErrorBanner({
        message: err instanceof ApiError ? err.message : "Unable to cancel order.",
      });
    } finally {
      cleanup();
      if (mountedRef.current) setCancellingOrder(false);
    }
  };

  const handleSaveMetadataPatch = useCallback(
    async (payload: MetadataPatchPayload): Promise<MetadataPatchResponse> => {
      if (!token || !memberKey) {
        throw new Error("Please sign in to edit session metadata.");
      }
      const { controller, cleanup } = createRequestController();
      try {
        const res = await patchChatMetadata(payload, token, controller.signal);
        if (!controller.signal.aborted && mountedRef.current) {
          setMetadata(res.metadata);
          setMetadataSyncedNotice(false);
          writeUserCache(memberKey, `metadata:${res.session_id}`, res.metadata);
          if (res.confirmations_invalidated) {
            setPendingConfirmation(null);
          }
          if (res.profile_updated && res.updated_profile) {
            const synced = userId
              ? { ...res.updated_profile, user_id: userId }
              : res.updated_profile;
            setProfile(synced);
            writeUserCache(memberKey, "profile", synced);
            setProfileUpdatedToast(true);
          }
        }
        return res;
      } finally {
        cleanup();
      }
    },
    [token, memberKey, userId, setProfile, createRequestController]
  );

  const cartItemCount = cart?.items?.reduce((sum, i) => sum + i.quantity, 0) ?? 0;

  const sidebarContent = (
    <div className="space-y-4">
      <div className="apple-surface-subtle flex items-center gap-1 rounded-full p-1">
        {(
          [
            { key: "inspector", label: "Inspector" },
            { key: "safety", label: "Safety Demo" },
            { key: "trace", label: "Trace" },
          ] as const
        ).map((tab) => {
          const active = activeSidePanel === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              aria-expanded={active}
              onClick={() => setActiveSidePanel(active ? null : tab.key)}
              className={`apple-btn flex min-h-[38px] flex-1 items-center justify-center rounded-full px-2.5 text-[11px] font-semibold ${
                active
                  ? "bg-white text-slate-900 shadow-sm dark:bg-slate-800 dark:text-white"
                  : "text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {activeSidePanel === "inspector" && (
        <SmartMetadataInspector
          metadata={metadata}
          sessionId={sessionId}
          syncedNotice={metadataSyncedNotice}
          onSavePatch={handleSaveMetadataPatch}
        />
      )}
      {activeSidePanel === "safety" && <SafetyDemoPanel token={token} />}
      {activeSidePanel === "trace" && <TraceViewerPanel trace={latestTrace} />}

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
          detailsHref={`/orders/${encodeURIComponent(activeOrder.order_id)}`}
        />
      )}
      <Link
        href="/orders"
        className="apple-btn apple-card flex min-h-[44px] w-full items-center justify-center rounded-2xl px-4 py-2.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 dark:text-slate-100 dark:hover:bg-slate-800/80"
      >
        View All Your Orders
      </Link>
    </div>
  );

  return (
    <div className="flex min-h-screen flex-col">
      <Navbar
        rightSlot={
          <button
            type="button"
            onClick={() => setMobileDrawerOpen(true)}
            className="apple-btn apple-hairline relative flex h-10 items-center gap-1.5 rounded-full border bg-white/80 px-3 text-xs font-medium text-slate-700 lg:hidden dark:bg-slate-900/70 dark:text-slate-200"
          >
            <ShoppingBag className="h-3.5 w-3.5 text-brand-500" />
            <span>Cart</span>
            {(cartItemCount > 0 || pendingConfirmation) && (
              <span className="tabular-nums flex h-4 min-w-[16px] items-center justify-center rounded-full bg-brand-600 px-1 text-[10px] font-bold text-white">
                {pendingConfirmation ? "!" : cartItemCount}
              </span>
            )}
          </button>
        }
      />

      <main className="mx-auto grid w-full max-w-7xl flex-1 grid-cols-1 gap-5 px-4 py-5 sm:px-6 lg:grid-cols-[minmax(0,1fr)_350px]">
        {/* Chat Column */}
        <section className="apple-card flex h-[calc(100vh-6.5rem)] min-h-[560px] flex-col overflow-hidden rounded-3xl">
          <div className="apple-hairline flex flex-wrap items-center justify-between gap-2 border-b px-5 py-3 text-[11px] text-slate-600 dark:text-slate-300">
            <div className="flex flex-wrap items-center gap-1.5">
              {(fullName || email) && (
                <span className="rounded-full bg-brand-50 px-2.5 py-0.5 font-semibold text-brand-700 dark:bg-brand-950/60 dark:text-brand-300">
                  {fullName ? `${fullName} (${email ?? ""})` : email}
                </span>
              )}
              {profile && (
                <>
                  <span className="apple-text-secondary font-medium">Guardrails:</span>
                  {profile.city && (
                    <span className="apple-surface-subtle rounded-full px-2.5 py-0.5 font-medium text-slate-700 dark:text-slate-200">
                      {profile.city}
                    </span>
                  )}
                  {profile.diet && (
                    <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 font-medium capitalize text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                      {profile.diet}
                    </span>
                  )}
                  {profile.allergens?.map((a) => (
                    <span
                      key={a}
                      className="rounded-full bg-red-50 px-2.5 py-0.5 font-medium capitalize text-red-700 dark:bg-red-950/60 dark:text-red-300"
                    >
                      no {a.replace("_", " ")}
                    </span>
                  ))}
                  {profile.budget != null && (
                    <span className="tabular-nums rounded-full bg-amber-50 px-2.5 py-0.5 font-medium text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                      ≤ ₹{profile.budget}
                    </span>
                  )}
                </>
              )}
            </div>

            {messages.length > 0 && (
              <button
                type="button"
                onClick={handleNewChat}
                className="apple-btn apple-surface-subtle inline-flex min-h-[32px] items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-200/80 dark:text-slate-200 dark:hover:bg-slate-700/80"
              >
                <RotateCcw className="h-3 w-3" />
                New chat
              </button>
            )}
          </div>

          {errorBanner && (
            <div
              className={`apple-enter mx-5 mt-3 flex items-start justify-between gap-2 rounded-2xl border px-4 py-3 text-xs ${
                errorBanner.isRateLimit
                  ? "border-amber-300/80 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200"
                  : "border-red-200/80 bg-red-50 text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
              }`}
            >
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <div>
                  <p className="font-semibold">
                    {errorBanner.isRateLimit ? "Rate Limit Reached (HTTP 429)" : "Notice"}
                  </p>
                  <p className="mt-0.5 leading-relaxed">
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
                aria-label="Dismiss notice"
                className="apple-btn rounded-full p-1 opacity-70 hover:opacity-100"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          <div
            ref={scrollContainerRef}
            onScroll={handleMessagesScroll}
            className="flex-1 space-y-5 overflow-y-auto px-5 py-6 sm:px-7"
          >
            {messages.length === 0 ? (
              <div className="mx-auto flex h-full max-w-xl flex-col items-center justify-center py-10 text-center">
                <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-brand-500 to-brand-600 text-white shadow-sm">
                  <Sparkles className="h-7 w-7" />
                </div>
                <h1 className="text-2xl font-semibold tracking-[-0.02em] text-slate-900 dark:text-white">
                  What are you craving today?
                </h1>
                <p className="apple-text-secondary mt-2 max-w-md text-[14px] leading-relaxed">
                  Genie searches menus, enforces your diet and allergen rules,
                  and always confirms before placing an order.
                </p>
                <div className="mt-6 flex flex-wrap justify-center gap-2">
                  {STARTER_PROMPTS.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      onClick={() => void sendMessage(prompt)}
                      className="apple-btn apple-surface-subtle min-h-[40px] rounded-full px-4 py-2 text-[13px] font-medium text-slate-700 hover:bg-brand-50 hover:text-brand-700 dark:text-slate-200 dark:hover:bg-brand-950/50 dark:hover:text-brand-300"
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
                  className={`apple-enter flex gap-3 ${msg.role === "user" ? "justify-end" : "justify-start"}`}
                >
                  {msg.role === "assistant" && (
                    <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-brand-50 text-brand-600 dark:bg-brand-950/70 dark:text-brand-300">
                      <Bot className="h-4 w-4" />
                    </span>
                  )}

                  <div className={`max-w-[82%] sm:max-w-[76%] ${msg.role === "user" ? "order-1" : ""}`}>
                    <div
                      className={`rounded-2xl px-4 py-3 text-[14px] leading-[1.6] whitespace-pre-wrap ${
                        msg.role === "user"
                          ? "bg-brand-600 text-white shadow-sm"
                          : "apple-surface-subtle text-slate-800 dark:text-slate-100"
                      }`}
                    >
                      {msg.pending && !msg.content ? (
                        <div className="space-y-2.5 py-0.5">
                          <div className="flex items-center gap-2 text-xs font-medium text-slate-600 dark:text-slate-300">
                            <Loader2 className="h-3.5 w-3.5 animate-spin text-brand-500" />
                            <span>
                              {statusText || (activeToolName ? `Running ${activeToolName}...` : "Thinking...")}
                            </span>
                          </div>
                          <div className="space-y-1.5">
                            <div className="shimmer-line h-2.5 w-44 animate-shimmer rounded-full" />
                            <div className="shimmer-line h-2.5 w-28 animate-shimmer rounded-full" />
                          </div>
                        </div>
                      ) : (
                        <>
                          {msg.content}
                          {streaming && streamingMsgId === msg.id && (
                            <span
                              aria-hidden="true"
                              className="ml-0.5 inline-block h-4 w-[3px] animate-pulse rounded-full bg-brand-500 align-text-bottom"
                            />
                          )}
                        </>
                      )}
                    </div>

                    {msg.role === "assistant" && <ToolCallDrawer traces={msg.toolCalls} />}
                  </div>

                  {msg.role === "user" && (
                    <span className="apple-surface-subtle order-2 mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-slate-600 dark:text-slate-300">
                      <UserIcon className="h-3.5 w-3.5" />
                    </span>
                  )}
                </div>
              ))
            )}

            {streaming && statusText && activeToolName && (
              <div className="apple-text-secondary flex items-center gap-2 pl-10 text-xs">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-brand-500" />
                <span>
                  {statusText} (<code className="font-mono font-semibold">{activeToolName}</code>)
                </span>
              </div>
            )}
            <div ref={bottomRef} />
          </div>

          {/* Floating frosted composer */}
          <div className="px-3 pb-3 pt-1 sm:px-5 sm:pb-4">
            {profileUpdatedToast && (
              <div className="apple-glass apple-enter mb-2.5 flex items-center justify-between gap-2 rounded-2xl border px-3.5 py-2 text-xs font-medium text-emerald-800 dark:text-emerald-300">
                <span className="flex items-center gap-2">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                  Profile updated —{" "}
                  <Link href="/profile" className="font-semibold underline hover:no-underline">
                    view in /profile
                  </Link>
                </span>
                <button
                  type="button"
                  onClick={() => setProfileUpdatedToast(false)}
                  aria-label="Dismiss profile updated notice"
                  className="apple-btn rounded-full p-1 opacity-70 hover:opacity-100"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            <form
              onSubmit={handleSubmit}
              className="apple-glass rounded-3xl border p-2.5 sm:p-3"
            >
              <div className="mb-2 flex flex-wrap items-center gap-1.5 px-1">
                {orderingContext?.is_override ? (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-300/70 bg-amber-50/90 px-2.5 py-0.5 text-[11px] font-medium text-amber-900 dark:border-amber-800/70 dark:bg-amber-950/60 dark:text-amber-200">
                    <ShieldCheck className="h-3 w-3 shrink-0" />
                    <span>
                      Custom order ({orderingContext.ordering_for === "family_or_friend" ? "family/friend" : "this order"}):{" "}
                      {orderingContext.effective_allergens.length > 0
                        ? `avoiding ${orderingContext.effective_allergens.join(", ")}`
                        : "no active allergens"}{" "}
                      · profile unchanged
                    </span>
                  </span>
                ) : (
                  <span className="apple-surface-subtle inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-medium text-slate-600 dark:text-slate-300">
                    <ShieldCheck className="h-3 w-3 shrink-0 text-emerald-500" />
                    <span>
                      Using profile allergies
                      {profile?.allergens?.length ? `: ${profile.allergens.join(", ")}` : " (none saved)"}
                    </span>
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  disabled={streaming}
                  placeholder="Ask Genie for restaurants, menus, cart edits, or order preview..."
                  className="apple-hairline min-h-[44px] flex-1 rounded-2xl border bg-white/90 px-4 py-2.5 text-[14px] text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20 disabled:opacity-60 dark:bg-slate-950/80 dark:text-white dark:placeholder:text-slate-500"
                />
                <button
                  type="button"
                  onClick={toggleVoiceInput}
                  disabled={streaming}
                  aria-label={isListening ? "Stop voice input" : "Start voice input"}
                  aria-pressed={isListening}
                  title="Voice input uses your browser's speech recognition. The microphone is off until you start it."
                  className={`apple-btn apple-hairline flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border disabled:opacity-50 ${
                    isListening
                      ? "border-red-300 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-950/60 dark:text-red-300"
                      : "bg-white/80 text-slate-600 hover:bg-white dark:bg-slate-900/70 dark:text-slate-300 dark:hover:bg-slate-800"
                  }`}
                >
                  {isListening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
                </button>
                {streaming ? (
                  <button
                    type="button"
                    onClick={stopGenerating}
                    aria-label="Stop generating"
                    title="Stop generating"
                    className="apple-btn flex h-11 shrink-0 items-center gap-1.5 rounded-2xl border border-red-200/80 bg-red-50 px-3.5 text-xs font-semibold text-red-700 hover:bg-red-100 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300 dark:hover:bg-red-950/80"
                  >
                    <Square className="h-3 w-3 fill-current" />
                    <span className="hidden sm:inline">Stop</span>
                  </button>
                ) : (
                  <button
                    type="submit"
                    disabled={isListening || !input.trim()}
                    aria-label="Send message"
                    className="apple-btn flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-brand-600 text-white shadow-sm hover:bg-brand-700 disabled:opacity-45"
                  >
                    <Send className="h-4 w-4" />
                  </button>
                )}
              </div>
              <p className="apple-text-secondary mt-1.5 px-1 text-[10px]">
                Voice input uses your browser&apos;s speech recognition. Review the transcript before sending.
              </p>
              {speechError && (
                <p role="alert" className="mt-1 px-1 text-xs text-red-600 dark:text-red-400">
                  {speechError}
                </p>
              )}
              {isListening && (
                <p role="status" className="mt-1 px-1 text-xs text-brand-700 dark:text-brand-300">
                  Listening… Select the microphone again when you&apos;re done.
                </p>
              )}
            </form>
          </div>
        </section>

        {/* Desktop Sidebar */}
        <aside className="hidden lg:block">{sidebarContent}</aside>
      </main>

      {/* Mobile Slide-Over Drawer */}
      {mobileDrawerOpen && (
        <div className="fixed inset-0 z-40 flex justify-end lg:hidden">
          <div
            className="fixed inset-0 bg-slate-950/40 backdrop-blur-sm"
            onClick={() => setMobileDrawerOpen(false)}
          />
          <div className="apple-glass relative z-50 flex h-full w-full max-w-sm flex-col overflow-y-auto border-l p-4">
            <div className="mb-4 flex items-center justify-between px-1">
              <h2 className="text-sm font-semibold tracking-[-0.01em] text-slate-900 dark:text-white">
                Cart &amp; Orders
              </h2>
              <button
                type="button"
                onClick={() => setMobileDrawerOpen(false)}
                aria-label="Close drawer"
                className="apple-btn apple-surface-subtle flex h-9 w-9 items-center justify-center rounded-full text-slate-700 dark:text-slate-200"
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

export default function ChatPage() {
  const router = useRouter();
  const { token, hydrated, memberKey, sessionEpoch } = useAuth();

  useEffect(() => {
    if (hydrated && !token) {
      router.replace("/login");
    }
  }, [hydrated, token, router]);

  if (!hydrated || !token) {
    return (
      <div className="min-h-screen">
        <Navbar />
        <main className="mx-auto max-w-7xl px-4 py-12 text-center text-sm text-slate-500 dark:text-slate-400">
          {hydrated ? "Redirecting to sign in..." : "Loading your session..."}
        </main>
      </div>
    );
  }

  return <ChatWorkspace key={`${memberKey ?? "session"}-${sessionEpoch}`} />;
}
