'use client';

import { useState, useRef, useEffect, useCallback } from 'react';
import { X, Send, Sparkles, Loader2, StopCircle, Calendar } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import remarkBreaks from 'remark-breaks';
import type { PriceFilterType } from './FilterBar';
import type { DateFilterType, DateRange as FeedDateRange, TimeOfDay } from '@/lib/types/filters';
import { parseChatSearchState, type ChatSearchState } from '@/lib/ai/chat/types';
import { useModal } from '@/lib/hooks/useModal';

interface ChatMessage {
  role: 'user' | 'assistant' | 'system';
  content: string;
}

interface ActiveFilters {
  search: string;
  priceFilter: PriceFilterType;
  tagsInclude: string[];
  tagsExclude: string[];
  selectedLocations: string[];
  dateFilter: DateFilterType;
  customDateRange: FeedDateRange;
  selectedDays: number[];
  selectedTimes: TimeOfDay[];
  customMaxPrice: number | null;
  selectedZips: string[];
  blockedHosts: string[];
  blockedKeywords: string[];
  hiddenFingerprints: { title: string; organizer: string }[];
  showDailyEvents: boolean;
}

interface AIChatModalProps {
  isOpen: boolean;
  onClose: () => void;
  totalCount: number; // Total events in database
  activeFilters: ActiveFilters;
}

function formatActiveFilters(filters: ActiveFilters): string {
  const lines: string[] = [];

  if (filters.search) {
    lines.push(`Search: "${filters.search}"`);
  }
  if (filters.priceFilter !== 'any') {
    const priceLabels: Record<PriceFilterType, string> = {
      any: 'Any Price',
      free: 'Free',
      under20: 'Under $20',
      under100: 'Under $100',
      custom: 'Custom',
    };
    lines.push(
      `Price: ${filters.priceFilter === 'custom' && filters.customMaxPrice !== null ? `Up to $${filters.customMaxPrice}` : priceLabels[filters.priceFilter]}`
    );
  }
  if (filters.dateFilter !== 'all') {
    lines.push(
      `Dates: ${filters.dateFilter === 'custom' ? `${filters.customDateRange.start || 'today'} through ${filters.customDateRange.end || 'all upcoming dates'}` : filters.dateFilter === 'dayOfWeek' ? 'selected weekdays' : filters.dateFilter}`
    );
  }
  if (filters.dateFilter === 'dayOfWeek' && filters.selectedDays.length > 0)
    lines.push(
      `Days: ${filters.selectedDays.map((day) => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][day]).join(', ')}`
    );
  if (filters.selectedTimes.length > 0) lines.push(`Time: ${filters.selectedTimes.join(', ')}`);
  if (filters.tagsInclude.length > 0) {
    lines.push(`Tags (include): ${filters.tagsInclude.join(', ')}`);
  }
  if (filters.tagsExclude.length > 0) {
    lines.push(`Tags (exclude): ${filters.tagsExclude.join(', ')}`);
  }
  if (filters.selectedLocations.length > 0) {
    lines.push(`Locations: ${filters.selectedLocations.join(', ')}`);
  }
  if (filters.selectedZips.length > 0) lines.push(`ZIP codes: ${filters.selectedZips.join(', ')}`);

  return lines.length > 0 ? lines.map((l) => `- ${l}`).join('\n') : '';
}

const SUGGESTIONS = [
  'Find me free live music tonight',
  "What's good for a date night on Saturday?",
  'Family-friendly outdoor events this weekend',
  'Jazz shows next month under $30',
];

const LOADING_MESSAGES = ['Reading request...', 'Reviewing events...', 'Thinking...'];

function getInitialMessage(eventCount: number, filters: ActiveFilters): string {
  const filterText = formatActiveFilters(filters);

  const lines: string[] = [
    eventCount > 0
      ? `I can help you find upcoming events by keyword, venue, date, price, and more.`
      : 'Tell me what you are looking for and I can search upcoming events or adjust your filters.',
  ];

  if (filterText) {
    lines.push(`**Your active filters:**\n${filterText}`);
  }

  lines.push(
    `Ask about any upcoming date, including next month or later. I can also refine a search or show more matches.`
  );

  return lines.join('\n\n');
}

export default function AIChatModal({
  isOpen,
  onClose,
  totalCount,
  activeFilters,
}: AIChatModalProps) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [isStreaming, setIsStreaming] = useState(false);
  const [retryText, setRetryText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loadingMessageIndex, setLoadingMessageIndex] = useState(0);
  const [currentSearch, setCurrentSearch] = useState<ChatSearchState | null>(null);
  const [searchCount, setSearchCount] = useState<number | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  // Read-only snapshots for the greeting so the reset effect can depend on `isOpen` alone
  const totalCountRef = useRef(totalCount);
  totalCountRef.current = totalCount;
  const activeFiltersRef = useRef(activeFilters);
  activeFiltersRef.current = activeFilters;
  const wasOpenRef = useRef(false);

  // Cycle through loading messages every 3 seconds
  useEffect(() => {
    if (!isLoading || isStreaming) {
      setLoadingMessageIndex(0);
      return;
    }

    const interval = setInterval(() => {
      setLoadingMessageIndex((prev) => (prev < LOADING_MESSAGES.length - 1 ? prev + 1 : prev));
    }, 3000);

    return () => clearInterval(interval);
  }, [isLoading, isStreaming]);

  // Initialize with greeting on the closed -> open transition only, so filter changes
  // made while chatting don't wipe the conversation
  useEffect(() => {
    if (isOpen) {
      if (wasOpenRef.current) return;
      wasOpenRef.current = true;
      const initialMessage = getInitialMessage(totalCountRef.current, activeFiltersRef.current);
      setMessages([{ role: 'assistant', content: initialMessage }]);
      setInput('');
      setError(null);
      setIsLoading(false);
      setIsStreaming(false);
      setCurrentSearch(null);
      setSearchCount(null);
    } else {
      wasOpenRef.current = false;
      // Cancel any ongoing stream when modal closes
      abortControllerRef.current?.abort();
    }
  }, [isOpen]);

  // Only auto-scroll when user sends a new message (not during streaming)
  const shouldScrollRef = useRef(false);
  useEffect(() => {
    if (shouldScrollRef.current) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
      shouldScrollRef.current = false;
    }
  }, [messages.length]); // Only trigger on message count change, not content updates

  const cancelStream = useCallback(() => {
    abortControllerRef.current?.abort();
    setIsStreaming(false);
    setIsLoading(false);
  }, []);

  const processStream = useCallback(async (response: Response): Promise<void> => {
    const reader = response.body?.getReader();
    const decoder = new TextDecoder();

    if (!reader) throw new Error('No response body');

    let finished = false;
    let assistantContent = '';
    let hasStartedStreaming = false;
    // Frames can be split across reads - keep the trailing partial line for the next chunk
    let buffer = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        // Flush any final UTF-8 bytes and parse a valid final line even if the
        // server closed without a trailing newline.
        buffer += decoder.decode();
      } else {
        buffer += decoder.decode(value, { stream: true });
      }
      const lines = buffer.split('\n');
      buffer = done ? '' : (lines.pop() ?? '');

      for (const line of lines) {
        // Skip empty lines and SSE comments
        if (!line.trim() || line.startsWith(':')) continue;

        if (line.startsWith('data: ')) {
          const data = line.slice(6); // Remove "data: " prefix

          // Check for stream end
          if (data.trim() === '[DONE]') {
            finished = true;
            continue;
          }

          type StreamFrame = {
            type?: string;
            data?: unknown;
            choices?: Array<{
              delta?: {
                content?: string;
              };
            }>;
          };

          let parsed: StreamFrame;
          try {
            parsed = JSON.parse(data) as StreamFrame;
          } catch {
            // Skip malformed JSON lines (SSE comments, etc.)
            continue;
          }

          // Handle our custom message types
          if (parsed.type === 'searchState' && parsed.data) {
            const state = parseChatSearchState(parsed.data);
            if (state) setCurrentSearch(state);
            if (
              typeof parsed.data === 'object' &&
              'eventCount' in parsed.data &&
              typeof parsed.data.eventCount === 'number'
            ) {
              const count = parsed.data.eventCount;
              setSearchCount(count);
              const display =
                'displayMessage' in parsed.data && typeof parsed.data.displayMessage === 'string'
                  ? parsed.data.displayMessage
                  : 'Searching events';
              setMessages((prev) => [
                ...prev,
                {
                  role: 'system',
                  content: `${display} (${count} found${state?.hasMore ? ', more available' : ''})`,
                },
              ]);
            }
            continue;
          }

          if (parsed.type === 'error') {
            throw new Error(typeof parsed.data === 'string' ? parsed.data : 'Unknown error');
          }

          // Handle regular OpenRouter streaming response
          const token = parsed.choices?.[0]?.delta?.content ?? '';
          if (token) {
            // Only switch to streaming mode when we get the first real token
            if (!hasStartedStreaming) {
              hasStartedStreaming = true;
              setIsStreaming(true);
              setIsLoading(false);
              // Add assistant message with the first token
              setMessages((prev) => [...prev, { role: 'assistant', content: token }]);
              assistantContent = token;
            } else {
              assistantContent += token;
              // Update the last message (assistant) with new content
              setMessages((prev) => {
                const updated = [...prev];
                updated[updated.length - 1] = {
                  role: 'assistant',
                  content: assistantContent,
                };
                return updated;
              });
            }
          }
        }
      }

      if (done) break;
    }
    if (!finished || !assistantContent.trim()) throw new Error('The answer was interrupted.');
  }, []);

  const sendMessage = useCallback(
    async (messageText?: string) => {
      const text = messageText || input.trim();
      if (!text || isLoading || isStreaming) return;

      const userMessage: ChatMessage = { role: 'user', content: text };
      const newMessages = [...messages, userMessage];
      setMessages(newMessages);
      setInput('');
      setIsLoading(true);
      setIsStreaming(false);
      setError(null);
      shouldScrollRef.current = true; // Scroll to show user's message

      // Create new AbortController for this request
      const controller = new AbortController();
      abortControllerRef.current = controller;

      try {
        const response = await fetch('/api/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            messages: messages
              .filter((m) => m.role !== 'system')
              .slice(1)
              .concat(userMessage)
              .slice(-59), // Skip initial greeting and system messages
            filters: {
              search: activeFilters.search || undefined,
              priceFilter: activeFilters.priceFilter,
              tagsInclude: activeFilters.tagsInclude,
              tagsExclude: activeFilters.tagsExclude,
              locations: activeFilters.selectedLocations,
              dateFilter: activeFilters.dateFilter,
              dateStart:
                activeFilters.dateFilter === 'custom'
                  ? activeFilters.customDateRange.start || undefined
                  : undefined,
              dateEnd:
                activeFilters.dateFilter === 'custom'
                  ? activeFilters.customDateRange.end || undefined
                  : undefined,
              days:
                activeFilters.dateFilter === 'dayOfWeek' ? activeFilters.selectedDays : undefined,
              times: activeFilters.selectedTimes,
              maxPrice:
                activeFilters.priceFilter === 'custom'
                  ? (activeFilters.customMaxPrice ?? undefined)
                  : undefined,
              zips: activeFilters.selectedZips,
              blockedHosts: activeFilters.blockedHosts,
              blockedKeywords: activeFilters.blockedKeywords,
              hiddenFingerprints: activeFilters.hiddenFingerprints,
              showDailyEvents: activeFilters.showDailyEvents,
            },
            currentSearch,
          }),
          signal: controller.signal,
        });

        // Check for non-streaming error responses
        const contentType = response.headers.get('content-type') || '';
        if (contentType.includes('application/json')) {
          const data = (await response.json()) as { error?: string };
          throw new Error(data.error ?? 'Failed to get response');
        }

        if (!response.ok) {
          throw new Error(`API error: ${response.status}`);
        }

        // Process answer tokens and save validated search state for follow-ups.
        await processStream(response);
      } catch {
        if (controller !== abortControllerRef.current) return;
        // Restore only completed turns and the search used before this request.
        setMessages(messages);
        setCurrentSearch(currentSearch);
        if (controller.signal.aborted) {
          setInput(text);
          return;
        }
        setRetryText(text);
        setError('Couldn’t finish the answer.');
      } finally {
        if (controller === abortControllerRef.current) {
          setIsLoading(false);
          setIsStreaming(false);
        }
      }
    },
    [input, isLoading, isStreaming, messages, activeFilters, currentSearch, processStream]
  );

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void sendMessage();
    }
  };

  // Handle clicking a suggestion button
  const handleSuggestionClick = useCallback(
    (suggestion: string) => {
      if (isLoading) return;
      void sendMessage(suggestion);
    },
    [isLoading, sendMessage]
  );

  const dialogRef = useRef<HTMLDivElement>(null);
  // On a phone, focusing the box on open throws up the keyboard, and iOS then scrolls
  // the chat and the page behind it around; there, wait for a tap instead
  const touch = typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;
  useModal(isOpen, onClose, dialogRef, touch ? undefined : inputRef);

  // Check if we should show suggestions (only when just the initial message exists)
  const showSuggestions =
    messages.length === 1 && messages[0].role === 'assistant' && !isLoading && !isStreaming;

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Ask AI about events"
        tabIndex={-1}
        className="outline-none bg-white dark:bg-gray-900 sm:rounded-xl shadow-xl w-full sm:max-w-2xl h-full sm:h-[80vh] sm:max-h-[600px] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex justify-between items-center p-4 border-b border-gray-200 dark:border-gray-700">
          <div className="flex items-center gap-2">
            <Sparkles className="text-brand-600 dark:text-brand-400" size={20} />
            <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">
              Ask AI about events
            </h2>
          </div>
          <button
            onClick={onClose}
            className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 p-1 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors cursor-pointer"
          >
            <X size={24} />
          </button>
        </div>

        {/* Messages */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {messages.map((message, index) => (
            <div
              key={index}
              className={`flex ${
                message.role === 'user'
                  ? 'justify-end'
                  : message.role === 'system'
                    ? 'justify-center'
                    : 'justify-start'
              }`}
            >
              {message.role === 'system' ? (
                // System message (date range indicator)
                <div className="flex items-center gap-2 px-3 py-1.5 bg-brand-50 dark:bg-brand-950/50 rounded-full">
                  <Calendar size={14} className="text-brand-500 dark:text-brand-400" />
                  <span className="text-xs text-brand-600 dark:text-brand-400 italic">
                    {message.content}
                  </span>
                </div>
              ) : (
                <div
                  className={`max-w-[85%] rounded-lg px-4 py-2 ${
                    message.role === 'user'
                      ? 'bg-brand-600 text-white'
                      : 'bg-gray-100 dark:bg-gray-800 text-gray-800 dark:text-gray-200'
                  }`}
                >
                  {message.role === 'user' ? (
                    <div className="whitespace-pre-wrap text-sm">{message.content}</div>
                  ) : (
                    <div className="text-sm prose prose-sm max-w-none prose-headings:text-gray-900 dark:prose-headings:text-gray-100 prose-headings:font-semibold prose-headings:mt-3 prose-headings:mb-2 prose-p:my-2 prose-ul:my-2 prose-ol:my-2 prose-li:my-0.5 prose-hr:my-3 prose-hr:border-gray-300 dark:prose-hr:border-gray-600 prose-strong:text-gray-900 dark:prose-strong:text-gray-100">
                      <ReactMarkdown
                        remarkPlugins={[remarkBreaks]}
                        components={{
                          a: ({ href, children }) => (
                            <a
                              href={href}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-brand-600 dark:text-brand-400 hover:text-brand-800 dark:hover:text-brand-300 no-underline hover:underline"
                            >
                              {children}
                            </a>
                          ),
                        }}
                      >
                        {message.content}
                      </ReactMarkdown>
                    </div>
                  )}
                </div>
              )}
            </div>
          ))}

          {isLoading && !isStreaming && (
            <div className="flex justify-start">
              <div className="bg-gray-100 dark:bg-gray-800 rounded-lg px-4 py-3">
                <div className="flex items-center gap-2 text-gray-500 dark:text-gray-400">
                  <Loader2 className="animate-spin" size={16} />
                  <span className="text-sm">{LOADING_MESSAGES[loadingMessageIndex]}</span>
                </div>
              </div>
            </div>
          )}

          {error && !isLoading && !isStreaming && (
            <div role="alert" className="text-center break-words">
              <div>{retryText}</div>
              {error}{' '}
              <button
                onClick={() => void sendMessage(retryText)}
                className="text-sm text-brand-600 dark:text-brand-400 hover:text-brand-800 dark:hover:text-brand-300 underline cursor-pointer"
              >
                Try again
              </button>
            </div>
          )}

          {/* Right under the greeting, where the eye already is */}
          {showSuggestions && (
            <div className="flex flex-wrap gap-2">
              {SUGGESTIONS.map((suggestion) => (
                <button
                  key={suggestion}
                  onClick={() => void handleSuggestionClick(suggestion)}
                  className="px-3 py-1.5 text-sm bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-300 rounded-full transition-colors cursor-pointer"
                >
                  {suggestion}
                </button>
              ))}
            </div>
          )}
          <div ref={messagesEndRef} />
        </div>

        {/* Input */}
        <div className="p-4 border-t border-gray-200 dark:border-gray-700">
          {/* Suggestion buttons */}
          <div className="flex gap-2">
            <input
              ref={inputRef}
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="Ask about events..."
              disabled={isLoading || isStreaming}
              className="flex-1 px-4 py-2 text-sm border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 rounded-lg focus:ring-2 focus:ring-brand-500 focus:border-brand-500 outline-none disabled:bg-gray-50 dark:disabled:bg-gray-900 disabled:text-gray-400"
            />
            {isStreaming ? (
              <button
                onClick={cancelStream}
                className="px-4 py-2 bg-brand-600 text-white rounded-lg hover:bg-brand-700 transition-colors cursor-pointer"
                title="Stop generating"
              >
                <StopCircle size={18} />
              </button>
            ) : (
              <button
                onClick={() => void sendMessage()}
                disabled={!input.trim() || isLoading}
                className="px-4 py-2 bg-brand-600 text-white rounded-lg hover:bg-brand-700 disabled:bg-gray-300 dark:disabled:bg-gray-700 disabled:cursor-not-allowed transition-colors cursor-pointer"
              >
                <Send size={18} />
              </button>
            )}
          </div>
          <p className="text-xs text-gray-400 dark:text-gray-500 mt-2 text-center">
            {searchCount === null
              ? 'Search all upcoming events by keyword, date, venue, and more'
              : `${searchCount} matches in the latest search${currentSearch?.hasMore ? ' · More available' : ''}`}
          </p>
        </div>
      </div>
    </div>
  );
}
