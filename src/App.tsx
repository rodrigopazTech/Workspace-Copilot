/**
 * Workspace AI Copilot - Conversational AI Chatbot for Google Workspace
 * Integrates Google Drive, Google Calendar, Gmail, and Google Tasks
 */
import React, { useState, useEffect } from 'react';
import { User } from 'firebase/auth';
import { initAuth, googleSignIn, logout, getAccessToken } from './services/auth';
import { SignInScreen } from './components/SignInScreen';
import { Header } from './components/Header';
import { ChatView } from './components/ChatView';
import { WorkspaceDashboard } from './components/WorkspaceDashboard';
import { KeepNotesView } from './components/KeepNotesView';
import {
  ChatMessage,
  WorkspaceAppType,
  ChatAttachment,
  WorkspaceMentionItem,
} from './types/workspace';

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [isInitializing, setIsInitializing] = useState(true);
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<'chat' | 'dashboard' | 'keep'>('chat');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [isLoadingChat, setIsLoadingChat] = useState(false);

  // Initialize auth listener on mount
  useEffect(() => {
    const unsubscribe = initAuth(
      (authedUser, token) => {
        setUser(authedUser);
        setAccessToken(token);
        setIsInitializing(false);
      },
      () => {
        setUser(null);
        setAccessToken(null);
        setIsInitializing(false);
      }
    );

    return () => unsubscribe();
  }, []);

  const handleSignIn = async () => {
    setIsLoggingIn(true);
    setLoginError(null);
    try {
      const result = await googleSignIn();
      if (result) {
        setUser(result.user);
        setAccessToken(result.accessToken);
      }
    } catch (err: any) {
      console.error('Sign-in failure:', err);
      setLoginError(
        err.message || 'Google Sign-in failed. Please verify popup blockers and try again.'
      );
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleLogout = async () => {
    await logout();
    setUser(null);
    setAccessToken(null);
    setMessages([]);
    setActiveTab('chat');
  };

  const handleSendMessage = async (
    text: string,
    appScope?: WorkspaceAppType,
    attachments?: ChatAttachment[],
    mentions?: WorkspaceMentionItem[]
  ) => {
    const hasAttachments = attachments && attachments.length > 0;
    const hasMentions = mentions && mentions.length > 0;
    if ((!text.trim() && !hasAttachments && !hasMentions) || isLoadingChat) return;

    let token = accessToken;
    if (!token) {
      token = await getAccessToken();
      if (!token) {
        setLoginError('Your session has expired. Please sign in again.');
        return;
      }
      setAccessToken(token);
    }

    // Add user message to state
    const userMessage: ChatMessage = {
      id: `user-${Date.now()}`,
      role: 'user',
      content:
        text.trim() ||
        (hasAttachments
          ? 'Analiza el archivo/imagen adjunto.'
          : hasMentions
          ? 'Analiza los recursos mencionados de Workspace.'
          : ''),
      timestamp: Date.now(),
      attachments: hasAttachments ? attachments : undefined,
      mentions: hasMentions ? mentions : undefined,
    };

    const newMessages = [...messages, userMessage];
    setMessages(newMessages);
    setIsLoadingChat(true);

    try {
      // Prepare payload for backend Gemini API
      // If a specific app scope is requested, prepend scope context to the latest query
      let promptContent = userMessage.content;
      if (appScope && appScope !== 'all') {
        const appNames: Record<WorkspaceAppType, string> = {
          all: 'Google Workspace',
          gmail: 'Gmail',
          calendar: 'Google Calendar',
          drive: 'Google Drive',
          tasks: 'Google Tasks',
          keep: 'Google Keep & Notas',
          sheets: 'Google Sheets',
          docs: 'Google Docs',
          slides: 'Google Slides',
          contacts: 'Google Contacts',
          forms: 'Google Forms',
          meet: 'Google Meet',
        };
        promptContent = `[Focus exclusively on ${appNames[appScope]}]: ${userMessage.content}`;
      }

      // Convert messages to history payload including attachments and mentions
      const chatPayload = {
        messages: newMessages.map((m, idx) => ({
          role: m.role,
          content: idx === newMessages.length - 1 ? promptContent : m.content,
          attachments: m.attachments,
          mentions: m.mentions,
        })),
        accessToken: token,
        userContext: {
          displayName: user?.displayName || undefined,
          email: user?.email || undefined,
          currentTime: new Date().toISOString(),
        },
      };

      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(chatPayload),
      });

      if (!response.ok) {
        const errJson = await response.json().catch(() => ({}));
        if (response.status === 401) {
          throw new Error('Access token has expired or is invalid. Please sign in again.');
        }
        throw new Error(errJson.error || `Server responded with status ${response.status}`);
      }

      const data = await response.json();

      const assistantMessage: ChatMessage = {
        id: `assistant-${Date.now()}`,
        role: 'assistant',
        content: data.text || 'I have consulted your Google Workspace.',
        timestamp: Date.now(),
        toolInvocations: data.toolInvocations,
        workspaceCards: data.workspaceCards,
        validation: data.validation,
      };

      setMessages((prev) => [...prev, assistantMessage]);
    } catch (err: any) {
      console.error('Chat error:', err);
      const errorMessage: ChatMessage = {
        id: `error-${Date.now()}`,
        role: 'assistant',
        content: `⚠️ **Unable to consult Google Workspace**: ${
          err.message || 'An unexpected error occurred.'
        }\n\nPlease try again or verify your connection.`,
        timestamp: Date.now(),
      };
      setMessages((prev) => [...prev, errorMessage]);
    } finally {
      setIsLoadingChat(false);
    }
  };

  const handleAskFromDashboard = (prompt: string) => {
    setActiveTab('chat');
    handleSendMessage(prompt);
  };

  // Initial loading state
  if (isInitializing) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <div className="flex flex-col items-center gap-3">
          <div className="w-10 h-10 border-4 border-blue-600 border-t-transparent rounded-full animate-spin" />
          <p className="text-xs text-slate-500 font-medium">Initializing Workspace Copilot...</p>
        </div>
      </div>
    );
  }

  // Not signed in
  if (!user || !accessToken) {
    return (
      <SignInScreen
        onSignIn={handleSignIn}
        isLoading={isLoggingIn}
        error={loginError}
      />
    );
  }

  // Signed in App
  return (
    <div className="min-h-screen bg-slate-50/50 flex flex-col">
      <Header
        user={user}
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        onLogout={handleLogout}
      />

      <main className="flex-1">
        {activeTab === 'chat' ? (
          <ChatView
            messages={messages}
            onSendMessage={handleSendMessage}
            isLoading={isLoadingChat}
            onClearChat={() => setMessages([])}
            userDisplayName={user.displayName?.split(' ')[0] || user.email?.split('@')[0]}
            accessToken={accessToken}
          />
        ) : activeTab === 'dashboard' ? (
          <WorkspaceDashboard
            accessToken={accessToken}
            onAskCopilot={handleAskFromDashboard}
          />
        ) : (
          <KeepNotesView
            accessToken={accessToken}
            userId={user.uid}
            onAskCopilot={handleAskFromDashboard}
          />
        )}
      </main>
    </div>
  );
}
