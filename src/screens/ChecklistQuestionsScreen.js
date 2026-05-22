import React, {
  useState,
  useEffect,
  useMemo,
  useContext,
  useCallback,
} from "react";
import {
  View,
  Text,
  TouchableOpacity,
  TextInput,
  Image,
  ScrollView,
  ActivityIndicator,
  Alert,
  StyleSheet,
} from "react-native";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import api, { STORAGE_BASE_URL } from "../api/api";
import { EntityContext } from "../contexts/EntityContext";
import { useSync } from "../contexts/SyncContext";
import { appendEntityParam, requireEntitySelection } from "../utils/entity";
import { normalizeChecklistRecord } from "../utils/checklistResponse";
import {
  pickOptimizedPhoto,
  showPhotoSourceOptions,
} from "../utils/photoPicker";
import sessionStore from "../services/offlineChecklists/sessionStore";
import {
  getCachedChecklistQuestions,
  setCachedChecklistQuestions,
} from "../services/cache";

const STATUS_OPTIONS = [
  { key: "OK", icon: "thumb-up" },
  { key: "NOT_OK", icon: "thumb-down" },
  { key: "DAMAGED", icon: "glass-fragile" },
  { key: "N/A", label: "N/A" },
];

const applyStoredQuestionOrder = (questions, orderIds) => {
  if (!Array.isArray(questions)) {
    return [];
  }

  if (!Array.isArray(orderIds) || orderIds.length === 0) {
    return [...questions];
  }

  const questionMap = new Map();
  questions.forEach((question) => {
    if (!question?.id) return;
    questionMap.set(String(question.id), question);
  });

  const ordered = [];
  orderIds.forEach((questionId) => {
    const key = String(questionId);
    if (!questionMap.has(key)) return;
    ordered.push(questionMap.get(key));
    questionMap.delete(key);
  });

  questionMap.forEach((value) => {
    ordered.push(value);
  });

  return ordered;
};

const normalizeQuestionsList = (value) => {
  if (Array.isArray(value)) {
    return value;
  }
  if (Array.isArray(value?.data)) {
    return value.data;
  }
  if (Array.isArray(value?.items)) {
    return value.items;
  }
  return [];
};

const createChecklistTraceId = (prefix, checklistId) =>
  `${prefix}-${checklistId || "new"}-${Date.now().toString(36)}`;

const logChecklistQuestions = (event, details = {}) => {
  console.log(`[ChecklistQuestions:${event}]`, details);
};

export default function ChecklistQuestionsScreen({ route, navigation }) {
  const {
    checklistId,
    templateId,
    onDone,
    onPending,
    readOnly,
    mode,
    entityId: routeEntityId,
    traceId: routeTraceId,
  } =
    route.params || {};
  const { currentEntityId, isSuperAdmin } = useContext(EntityContext);
  const { enqueueSubmission, queues, retryEntry, online } = useSync();
  const [questions, setQuestions] = useState([]);
  const [answers, setAnswers] = useState({});
  const [photos, setPhotos] = useState({});
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);
  const [localSession, setLocalSession] = useState(null);

  const HOME_ROUTE = "Dashboard";
  const isReadOnly = useMemo(() => Boolean(readOnly), [readOnly]);
  const requireEntity = requireEntitySelection(isSuperAdmin, currentEntityId);
  const localSessionId = localSession?.id ?? null;
  const serverChecklistId = localSession?.serverChecklistId ?? null;
  const traceId = useMemo(
    () => routeTraceId || createChecklistTraceId("answers", checklistId),
    [routeTraceId, checklistId]
  );
  const resolvedEntityId =
    currentEntityId ??
    localSession?.entityId ??
    localSession?.routeSnapshot?.entity_id ??
    localSession?.routeSnapshot?.entityId ??
    routeEntityId ??
    null;

  useEffect(() => {
    let cancelled = false;

    async function loadSession() {
      if (!checklistId) {
        setLocalSession(null);
        return;
      }

      try {
        logChecklistQuestions("load-session-start", {
          traceId,
          checklistId,
        });
        const session = await sessionStore.getSession(checklistId);
        logChecklistQuestions("load-session-result", {
          traceId,
          checklistId,
          hasSession: Boolean(session?.id),
          sessionId: session?.id || null,
          serverChecklistId: session?.serverChecklistId || null,
          status: session?.status || null,
          syncStatus: session?.syncStatus || null,
          responses: session?.responses ? Object.keys(session.responses).length : 0,
        });
        if (!cancelled) {
          setLocalSession(session);
        }
      } catch (sessionError) {
        console.warn(
          "Falha ao carregar sessão offline do checklist",
          sessionError
        );
        if (!cancelled) {
          setLocalSession(null);
        }
      }
    }

    loadSession();

    return () => {
      cancelled = true;
    };
  }, [checklistId, traceId]);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      setLoading(true);
      setError(null);

      if (requireEntity) {
        setQuestions([]);
        setAnswers({});
        setPhotos({});
        setLoading(false);
        return;
      }

      try {
        let resolvedTemplateId = templateId || localSession?.templateId || null;

        if (!resolvedTemplateId && checklistId) {
          try {
            logChecklistQuestions("load-checklist-detail-request", {
              traceId,
              checklistId,
            });
            const checklistRes = await api.get(`/checklists/${checklistId}`, {
              params: appendEntityParam({}, isSuperAdmin, currentEntityId),
              debugTraceId: traceId,
            });
            const checklistData = normalizeChecklistRecord(checklistRes);
            resolvedTemplateId =
              checklistData?.checklist_template_id ??
              checklistData?.template_id ??
              checklistData?.templateId ??
              null;
            logChecklistQuestions("load-checklist-detail-response", {
              traceId,
              checklistId,
              resolvedTemplateId,
              responseId: checklistData?.id || null,
            });
          } catch (err) {
            console.error(
              "Error loading checklist details",
              err?.response?.data || err?.message || err
            );
          }
        }

        if (!resolvedTemplateId) {
          throw new Error("Template não encontrado para este checklist.");
        }

        const cacheEntityId =
          localSession?.entityId ?? currentEntityId ?? null;

        let fetchedQuestions = [];
        let questionsFromApi = false;

        try {
          logChecklistQuestions("load-questions-request", {
            traceId,
            templateId: resolvedTemplateId,
            entityId: cacheEntityId,
          });
          const questionsRes = await api.get(`/questions`, {
            params: appendEntityParam(
              { template_id: resolvedTemplateId },
              isSuperAdmin,
              cacheEntityId
            ),
            debugTraceId: traceId,
          });
          fetchedQuestions = normalizeQuestionsList(questionsRes?.data);
          questionsFromApi = true;
          logChecklistQuestions("load-questions-response", {
            traceId,
            templateId: resolvedTemplateId,
            questions: fetchedQuestions.length,
          });
          await setCachedChecklistQuestions(resolvedTemplateId, fetchedQuestions, {
            entityId: cacheEntityId,
          });
        } catch (questionError) {
          console.error(
            "Error loading checklist questions",
            questionError?.response?.data || questionError?.message || questionError
          );

          const cachedQuestions = await getCachedChecklistQuestions(
            resolvedTemplateId,
            { entityId: cacheEntityId },
            []
          );
          fetchedQuestions = Array.isArray(cachedQuestions)
            ? cachedQuestions
            : [];
          logChecklistQuestions("load-questions-cache-fallback", {
            traceId,
            templateId: resolvedTemplateId,
            questions: fetchedQuestions.length,
            errorMessage: questionError?.message || null,
          });

          if (!fetchedQuestions.length) {
            const message =
              questionError?.response?.data?.message ||
              questionError?.message ||
              "Não foi possível carregar as perguntas do checklist.";
            throw new Error(message);
          }
        }

        if (cancelled) return;

        const orderedQuestions = applyStoredQuestionOrder(
          fetchedQuestions,
          localSession?.templateQuestionIds
        );
        setQuestions(orderedQuestions);
        logChecklistQuestions("questions-ready", {
          traceId,
          checklistId,
          templateId: resolvedTemplateId,
          questions: orderedQuestions.length,
          fromApi: questionsFromApi,
          hasLocalSession: Boolean(localSessionId),
          localSessionId,
        });

        if (localSessionId) {
          try {
            const templateQuestionIds = orderedQuestions
              .map((question) =>
                question?.id !== undefined && question?.id !== null
                  ? String(question.id)
                  : null
              )
              .filter((value) => value !== null);

            const updatedSession = await sessionStore.updateSession(
              localSessionId,
              {
                templateId: resolvedTemplateId,
                templateQuestionIds,
              }
            );

            if (!cancelled && updatedSession) {
              setLocalSession(updatedSession);
            }
            logChecklistQuestions("session-template-updated", {
              traceId,
              localSessionId,
              templateId: resolvedTemplateId,
              questionIds: templateQuestionIds,
            });
          } catch (sessionError) {
            console.warn(
              "Falha ao atualizar sessão offline com dados do template",
              sessionError
            );
          }
        }

        let answersData = null;
        if (checklistId) {
          try {
            logChecklistQuestions("load-existing-answers-request", {
              traceId,
              checklistId,
              entityId: cacheEntityId,
            });
            const answersRes = await api.get(`/answers`, {
              params: appendEntityParam(
                { checklist_id: checklistId },
                isSuperAdmin,
                cacheEntityId
              ),
              debugTraceId: traceId,
            });
            answersData = Array.isArray(answersRes?.data)
              ? answersRes.data
              : [];
            logChecklistQuestions("load-existing-answers-response", {
              traceId,
              checklistId,
              answers: answersData.length,
            });
          } catch (answersError) {
            console.error(
              "Error loading checklist answers",
              answersError?.response?.data ||
                answersError?.message ||
                answersError
            );
          }
        }

        if (cancelled) return;

        if (Array.isArray(answersData)) {
          const questionMap = new Map(
            orderedQuestions.map((q) => [q.id, q])
          );
          const answersMap = {};
          const photosMap = {};

          answersData.forEach((ans) => {
            const normalizedAnswer = ans.answer === "NA" ? "N/A" : ans.answer;
            answersMap[ans.question_id] = {
              questionId: ans.question_id,
              text:
                ans.question?.text || questionMap.get(ans.question_id)?.text || "",
              answer: normalizedAnswer,
              note: ans.comment || "",
              existing: true,
            };

            const photoUrl = ans.photo_url || ans.photo || ans.photo_path;
            if (photoUrl) {
              photosMap[ans.question_id] = photoUrl;
            }
          });

          setAnswers(answersMap);
          if (isReadOnly) {
            setPhotos(photosMap);
          }
          logChecklistQuestions("existing-answers-applied", {
            traceId,
            checklistId,
            answers: Object.keys(answersMap).length,
            photos: Object.keys(photosMap).length,
            readOnly: isReadOnly,
          });
        } else if (!checklistId) {
          setAnswers({});
          setPhotos({});
        }

        if (!questionsFromApi && !Array.isArray(answersData)) {
          setError(null);
        }
      } catch (err) {
        console.error(
          "Error loading checklist data",
          err?.response?.data || err?.message || err
        );
        if (!cancelled) {
          const message =
            err?.response?.data?.message || err?.message ||
            "Não foi possível carregar o checklist.";
          setError(message);
          Alert.alert("Erro", message);
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    load();

    return () => {
      cancelled = true;
    };
  }, [
    checklistId,
    templateId,
    isReadOnly,
    isSuperAdmin,
    currentEntityId,
    requireEntity,
    localSession?.id,
    traceId,
  ]);

  useEffect(() => {
    if (isReadOnly) return;
    if (!localSession?.responses) return;
    if (!Array.isArray(questions) || questions.length === 0) return;

    const responses = localSession.responses;

    setAnswers((prev) => {
      let changed = false;
      const next = { ...prev };

      questions.forEach((question) => {
        const key = String(question.id);
        const stored = responses[key];
        if (!stored) return;

        const existing = next[question.id] || {};
        const nextAnswer =
          stored.answer !== undefined ? stored.answer : existing.answer;
        const nextNote =
          stored.note !== undefined ? stored.note : existing.note || "";
        const nextText = stored.text || question.text || existing.text || "";

        if (
          existing.answer !== nextAnswer ||
          (existing.note || "") !== (nextNote || "") ||
          (existing.text || "") !== (nextText || "")
        ) {
          next[question.id] = {
            questionId: question.id,
            text: nextText,
            answer: nextAnswer ?? null,
            note: nextNote ?? "",
          };
          changed = true;
        } else if (!existing.questionId) {
          next[question.id] = {
            questionId: question.id,
            text: nextText,
            answer: nextAnswer ?? null,
            note: nextNote ?? "",
          };
          changed = true;
        }
      });

      return changed ? next : prev;
    });

    setPhotos((prev) => {
      let changed = false;
      const next = { ...prev };

      questions.forEach((question) => {
        const key = String(question.id);
        const stored = responses[key];
        if (!stored) return;
        if (stored.photo && next[question.id] !== stored.photo) {
          next[question.id] = stored.photo;
          changed = true;
        }
      });

      return changed ? next : prev;
    });
  }, [isReadOnly, localSession, questions]);

  const persistResponse = useCallback(
    (questionId, patch = {}) => {
      if (!localSessionId) {
        logChecklistQuestions("response-not-persisted-no-session", {
          traceId,
          checklistId,
          questionId,
          patchKeys: Object.keys(patch || {}),
        });
        return;
      }
      logChecklistQuestions("response-save-request", {
        traceId,
        localSessionId,
        questionId,
        patchKeys: Object.keys(patch || {}),
        hasPhoto: Boolean(patch?.photo),
      });
      sessionStore
        .saveResponse(localSessionId, { questionId, ...patch })
        .then((updated) => {
          if (updated) {
            setLocalSession(updated);
          }
          logChecklistQuestions("response-save-result", {
            traceId,
            localSessionId,
            questionId,
            saved: Boolean(updated),
            pendingResponses: updated?.responses
              ? Object.keys(updated.responses).length
              : null,
          });
        })
        .catch((persistError) => {
          console.warn(
            "Falha ao salvar resposta do checklist offline",
            persistError
          );
        });
    },
    [checklistId, localSessionId, traceId]
  );

  const checklistQueueEntries = useMemo(() => {
    const queue = queues?.checklist;
    if (!Array.isArray(queue)) return [];

    const idAsString =
      checklistId !== undefined && checklistId !== null
        ? String(checklistId)
        : null;
    const sessionId = localSessionId ? String(localSessionId) : null;
    const serverId = serverChecklistId ? String(serverChecklistId) : null;

    return queue.filter((entry) => {
      if (!entry) return false;
      if (entry.meta?.operation !== "answers") return false;

      if (sessionId && entry.meta?.localSessionId === sessionId) {
        return true;
      }

      const payloadChecklistId = entry.payload?.checklistId
        ? String(entry.payload.checklistId)
        : null;
      const metaChecklistId = entry.meta?.checklistId
        ? String(entry.meta.checklistId)
        : null;

      if (serverId) {
        if (payloadChecklistId === serverId || metaChecklistId === serverId) {
          return true;
        }
      }

      if (idAsString) {
        if (
          payloadChecklistId === idAsString ||
          metaChecklistId === idAsString
        ) {
          return true;
        }
        const clientChecklistId = entry.meta?.clientChecklistId
          ? String(entry.meta.clientChecklistId)
          : null;
        if (clientChecklistId === idAsString) {
          return true;
        }
      }

      return false;
    });
  }, [queues, localSessionId, serverChecklistId, checklistId]);

  const latestQueueEntry = useMemo(() => {
    if (!checklistQueueEntries.length) return null;
    const ordered = [...checklistQueueEntries].sort((a, b) => {
      const aDate = new Date(a.updatedAt || a.createdAt || 0).getTime();
      const bDate = new Date(b.updatedAt || b.createdAt || 0).getTime();
      return aDate - bDate;
    });
    return ordered[ordered.length - 1];
  }, [checklistQueueEntries]);

  useEffect(() => {
    if (!localSessionId) return;
    if (!latestQueueEntry) return;
    if (latestQueueEntry.status !== "sent") return;

    let cancelled = false;

    async function refreshSession() {
      try {
        const updated = await sessionStore.getSession(localSessionId);
        if (!cancelled && updated) {
          setLocalSession(updated);
        }
      } catch (refreshError) {
        console.warn(
          "Falha ao atualizar sessão offline após processamento da fila",
          refreshError
        );
      }
    }

    refreshSession();

    return () => {
      cancelled = true;
    };
  }, [localSessionId, latestQueueEntry]);

  const handleRetrySync = useCallback(() => {
    if (!latestQueueEntry) return;
    retryEntry("checklist", latestQueueEntry.id).catch((retryError) => {
      console.warn("Falha ao reprocessar envio do checklist", retryError);
    });
  }, [latestQueueEntry, retryEntry]);

  const queueStatus = latestQueueEntry?.status || null;
  const waitingSync = queueStatus === "pending" || queueStatus === "sending";
  const buttonDisabled = submitting || waitingSync;
  const showButtonSpinner = submitting || waitingSync;

  let submitLabel = "Enviar Checklist";
  if (submitting) {
    submitLabel = "Preparando envio...";
  } else if (queueStatus === "sending") {
    submitLabel = "Enviando respostas...";
  } else if (queueStatus === "pending") {
    submitLabel = "Aguardando sincronização...";
  } else if (queueStatus === "error") {
    submitLabel = "Reenviar respostas";
  }

  const bannerTitle = (() => {
    if (!queueStatus) return null;
    if (queueStatus === "sent") return "Respostas sincronizadas";
    if (queueStatus === "error") return "Falha ao enviar respostas";
    if (queueStatus === "sending") return "Enviando respostas";
    return "Envio pendente";
  })();

  const bannerMessage = (() => {
    if (!queueStatus) return null;
    if (queueStatus === "sent") {
      return "Todas as respostas foram enviadas com sucesso.";
    }
    if (queueStatus === "error") {
      return (
        latestQueueEntry?.lastError ||
        "Não foi possível enviar as respostas. Tente novamente quando estiver online."
      );
    }
    if (queueStatus === "sending") {
      return "As respostas estão sendo enviadas. Mantenha o aplicativo aberto.";
    }
    return "As respostas foram salvas e serão sincronizadas quando houver conexão.";
  })();

  const selectStatus = (q, key) => {
    if (isReadOnly) return;
    setAnswers((prev) => {
      const prevEntry = prev[q.id] || {};
      const note = prevEntry.note || "";
      const nextEntry = {
        questionId: q.id,
        text: q.text,
        answer: key,
        note,
        existing: prevEntry.existing,
      };
      const next = {
        ...prev,
        [q.id]: nextEntry,
      };
      persistResponse(q.id, { answer: key, note, text: q.text });
      return next;
    });
  };

  const saveQuestionPhoto = async (q, source) => {
    if (isReadOnly) return;
    const uri = await pickOptimizedPhoto({
      source,
      cameraQuality: 0.6,
      libraryQuality: 1,
      missingPhotoMessage: "Não foi possível obter a foto.",
      optimizeWarning: "Falha ao otimizar imagem do checklist",
    });
    if (!uri) return;
    setPhotos((prev) => ({ ...prev, [q.id]: uri }));
    persistResponse(q.id, { photo: uri, text: q.text });
  };

  const pickPhoto = (q) => {
    if (isReadOnly) return;
    showPhotoSourceOptions({
      title: "Foto da resposta",
      message: "Escolha como deseja anexar a foto.",
      cameraLabel: photos[q.id] ? "Refazer foto" : "Tirar foto",
      libraryLabel: photos[q.id] ? "Trocar pela galeria" : "Escolher da galeria",
      onSelect: (source) => saveQuestionPhoto(q, source),
    });
  };

  const handleNoteChange = useCallback(
    (id, text) => {
      if (isReadOnly) return;
      const question = questions.find((item) => item.id === id);
      setAnswers((prev) => {
        const prevEntry = prev[id] || {};
        const entry = {
          questionId: id,
          text: question?.text || prevEntry.text || "",
          answer: prevEntry.answer ?? null,
          note: text,
          existing: prevEntry.existing,
        };
        persistResponse(id, { note: text, text: entry.text });
        return { ...prev, [id]: entry };
      });
    },
    [isReadOnly, persistResponse, questions]
  );

  const handleSubmit = async () => {
    if (isReadOnly) return;
    logChecklistQuestions("submit-start", {
      traceId,
      checklistId,
      templateId,
      localSessionId,
      serverChecklistId,
      mode,
      online,
      questions: Array.isArray(questions) ? questions.length : 0,
      answered: Object.values(answers || {}).filter((entry) => entry?.answer).length,
      photos: Object.keys(photos || {}).length,
      entityId: resolvedEntityId,
    });
    if (!Array.isArray(questions) || questions.length === 0) {
      logChecklistQuestions("submit-blocked-no-questions", {
        traceId,
        checklistId,
      });
      Alert.alert(
        "Erro",
        "Perguntas do checklist não carregadas. Tente novamente."
      );
      return;
    }
    // validação
    for (let q of questions) {
      const ans = answers[q.id];
      if (!ans?.answer) {
        logChecklistQuestions("submit-blocked-missing-answer", {
          traceId,
          checklistId,
          questionId: q.id,
        });
        Alert.alert("Pendência", `Responda: ${q.text}`);
        return;
      }
      const needPhoto =
        ans.answer === "DAMAGED" ||
        (ans.answer === "OK" && q.require_photo_ok === 1) ||
        (ans.answer === "NOT_OK" && q.require_photo_not_ok === 1);
      if (needPhoto && !photos[q.id]) {
        logChecklistQuestions("submit-blocked-missing-photo", {
          traceId,
          checklistId,
          questionId: q.id,
          answer: ans.answer,
        });
        Alert.alert("Foto necessária", `Anexe uma foto: ${q.text}`);
        return;
      }
    }

    setSubmitting(true);
    try {
      const answerList = questions.map((q) => {
        const ans = answers[q.id] || {};
        return {
          questionId: q.id,
          answer: ans.answer,
          note: ans.note || "",
        };
      });

      const attachments = questions
        .map((q) => {
          const photoUri = photos[q.id];
          if (!photoUri) return null;
          return {
            field: "photo",
            questionId: q.id,
            uri: photoUri,
            name: `checklist-answer-${q.id}.jpg`,
            mimeType: "image/jpeg",
          };
        })
        .filter(Boolean);

      const rawChecklistId =
        serverChecklistId ??
        (checklistId && /^\d+$/.test(String(checklistId))
          ? String(checklistId)
          : null);

      const payload = {
        answers: answerList,
      };

      if (rawChecklistId) {
        payload.checklistId = rawChecklistId;
      }

      const meta = {
        operation: "answers",
        traceId,
        includeEntity: resolvedEntityId != null,
        entityId: resolvedEntityId,
        mode,
        localSessionId: localSessionId ?? null,
        clientChecklistId: localSessionId ?? null,
        clientChecklistUuid: localSessionId || checklistId || null,
        questionOrder: questions.map((q) => q.id),
        force: "answers",
      };

      if (rawChecklistId) {
        meta.checklistId = rawChecklistId;
      }

      const shouldProcessImmediately = online || Boolean(rawChecklistId);
      console.log("[ChecklistSubmit] Prepared answers", {
        traceId,
        answers: answerList.length,
        attachments: attachments.length,
        checklistId: rawChecklistId,
        routeChecklistId: checklistId,
        localSessionId,
        mode,
        online,
        processImmediately: shouldProcessImmediately,
        entityId: resolvedEntityId,
        questionIds: answerList.map((answer) => answer.questionId),
        endpoint: "/answers",
      });

      const entry = await enqueueSubmission("checklist", {
        payload,
        attachments,
        meta,
      }, {
        processImmediately: shouldProcessImmediately,
      });

      console.log("[ChecklistSubmit] Enqueued answers", {
        traceId,
        entryId: entry?.id,
        answers: answerList.length,
        checklistId: rawChecklistId,
        mode,
        payloadKeys: Object.keys(payload),
        metaKeys: Object.keys(meta),
        status: entry?.status,
        processedImmediately: shouldProcessImmediately,
        lastError: entry?.lastError || null,
      });

      if (entry?.status === "sent") {
        logChecklistQuestions("submit-sent", {
          traceId,
          entryId: entry?.id,
          checklistId: rawChecklistId,
          localSessionId,
        });
        if (localSessionId) {
          try {
            const updatedSession = await sessionStore.getSession(localSessionId);
            if (updatedSession) {
              await sessionStore.clearResponses(localSessionId);
              await sessionStore.resolveSession(localSessionId, { checklistId: rawChecklistId || updatedSession.serverChecklistId || null, status: "synced" });
              const refreshed = await sessionStore.getSession(localSessionId);
              if (refreshed) { setLocalSession(refreshed); }
              logChecklistQuestions("session-cleared-after-sent", {
                traceId,
                localSessionId,
                checklistId: rawChecklistId || updatedSession.serverChecklistId || null,
              });
            }
          } catch (sessionError) {
            console.warn(
              "Falha ao atualizar sessão offline após envio",
              sessionError
            );
          }
        }

        if (typeof onDone === "function") {
          try {
            logChecklistQuestions("submit-onDone-start", {
              traceId,
              checklistId,
              entryId: entry?.id,
            });
            const handled = await onDone(checklistId, {
              entry,
              localSessionId,
            });
            logChecklistQuestions("submit-onDone-result", {
              traceId,
              checklistId,
              entryId: entry?.id,
              handled,
            });
            if (handled !== false) {
              return;
            }
          } catch (callbackError) {
            console.warn(
              "Falha ao executar callback de conclusão do checklist",
              callbackError
            );
          }
        }
        Alert.alert("Sucesso", "Checklist enviado!");
        navigation.navigate("Dashboard");
        return;
      }

      if (entry?.status === "error") {
        logChecklistQuestions("submit-error-entry", {
          traceId,
          entryId: entry?.id,
          checklistId: rawChecklistId,
          lastError: entry?.lastError || null,
        });
        Alert.alert(
          "Erro",
          entry?.lastError || "Falha ao enviar respostas. Elas serão reprocessadas automaticamente."
        );
        return;
      }

      if (typeof onPending === "function") {
        try {
          logChecklistQuestions("submit-onPending-start", {
            traceId,
            checklistId,
            entryId: entry?.id,
            status: entry?.status || null,
          });
          const handled = await onPending(checklistId, {
            entry,
            localSessionId,
          });
          logChecklistQuestions("submit-onPending-result", {
            traceId,
            checklistId,
            entryId: entry?.id,
            handled,
          });
          if (handled !== false) {
            return;
          }
        } catch (callbackError) {
          console.warn(
            "Falha ao executar callback de pendência do checklist",
            callbackError
          );
        }
      }

      logChecklistQuestions("submit-pending", {
        traceId,
        entryId: entry?.id,
        checklistId: rawChecklistId,
        status: entry?.status || null,
      });
      Alert.alert(
        "Sincronização pendente",
        "As respostas foram salvas e serão enviadas quando a conexão retornar.",
        [
          {
            text: "OK",
            onPress: () => navigation.navigate("Dashboard"),
          },
        ]
      );
      navigation.navigate("Dashboard");
    } catch (err) {
      console.error("Error enqueueing checklist answers", {
        traceId,
        response: err?.response,
        message: err?.message,
        error: err,
      });
      Alert.alert(
        "Erro",
        "Falha ao preparar o envio das respostas. Tente novamente."
      );
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color="#FFF" />
      </View>
    );
  }

  if (requireEntity) {
    return (
      <View style={styles.center}>
        <Text style={styles.noticeText}>
          Selecione uma entidade para visualizar este checklist.
        </Text>
      </View>
    );
  }

  return (
    <ScrollView
      contentContainerStyle={styles.container}
      keyboardShouldPersistTaps="handled"
    >
      <View style={styles.topBar}>
        <TouchableOpacity
          style={[styles.topBtn, styles.menuBtn]}
          onPress={() => {
            navigation.reset({ index: 0, routes: [{ name: HOME_ROUTE }] });
          }}
        >
          <Text style={styles.topBtnText}>Voltar</Text>
        </TouchableOpacity>
      </View>

      {error && <Text style={styles.errorText}>{error}</Text>}

      {bannerTitle && (
        <View
          style={[
            styles.syncBanner,
            queueStatus === "error"
              ? styles.syncBannerError
              : queueStatus === "sent"
              ? styles.syncBannerSuccess
              : styles.syncBannerPending,
          ]}
        >
          <Text style={styles.syncBannerTitle}>{bannerTitle}</Text>
          {bannerMessage ? (
            <Text style={styles.syncBannerMessage}>{bannerMessage}</Text>
          ) : null}
          {queueStatus === "error" && (
            <TouchableOpacity
              style={styles.retryBtn}
              onPress={handleRetrySync}
            >
              <Text style={styles.retryText}>Tentar novamente</Text>
            </TouchableOpacity>
          )}
        </View>
      )}

      {questions.map((q) => {
        const ans = answers[q.id] || {};
        const needPhoto =
          ans.answer === "DAMAGED" ||
          (ans.answer === "OK" && q.require_photo_ok === 1) ||
          (ans.answer === "NOT_OK" && q.require_photo_not_ok === 1);

        return (
          <View key={q.id} style={styles.card}>
            <Text style={styles.question}>{q.text}</Text>
            <View style={styles.statusRow}>
              {STATUS_OPTIONS.map((opt) => (
                <TouchableOpacity
                  key={opt.key}
                  style={[
                    styles.statusBtn,
                    ans.answer === opt.key && styles.selected,
                    isReadOnly && styles.disabledBtn,
                  ]}
                  onPress={() => selectStatus(q, opt.key)}
                  disabled={isReadOnly}
                >
                  {opt.icon ? (
                    <MaterialCommunityIcons
                      name={opt.icon}
                      size={24}
                      color="#FFF"
                    />
                  ) : (
                    <Text style={styles.statusLabel}>{opt.label}</Text>
                  )}
                </TouchableOpacity>
              ))}
            </View>

            {needPhoto && !isReadOnly && (
              <TouchableOpacity
                style={styles.photoBtn}
                onPress={() => pickPhoto(q)}
              >
                <Text style={styles.photoText}>
                  {photos[q.id] ? "Alterar Foto" : "Anexar Foto"}
                </Text>
              </TouchableOpacity>
            )}

            {photos[q.id] && (
              // console.log("Rendering photo for question", photos[q.id]),
              isReadOnly ? (
                <Image source={{ uri: `${STORAGE_BASE_URL.replace(/\/$/, "")}/${photos[q.id]}` }} style={styles.photo} />
              ) : (
                <Image source={{ uri: photos[q.id] }} style={styles.photo} />
              )
            )}

            <TextInput
              style={styles.noteInput}
              placeholder="Observação (opcional)"
              placeholderTextColor="#94A3B8"
              value={answers[q.id]?.note || ""}
              onChangeText={(text) => handleNoteChange(q.id, text)}
              editable={!isReadOnly}
              selectTextOnFocus={!isReadOnly}
            />
          </View>
        );
      })}

      {!isReadOnly && (
        <TouchableOpacity
          style={[
            styles.submitBtn,
            buttonDisabled && styles.submitBtnDisabled,
          ]}
          onPress={handleSubmit}
          disabled={buttonDisabled}
        >
          {showButtonSpinner ? (
            <ActivityIndicator color="#2563EB" />
          ) : (
            <Text style={styles.submitText}>{submitLabel}</Text>
          )}
        </TouchableOpacity>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  center: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: "#0F172A",
  },
  container: { padding: 4, backgroundColor: "#0F172A", alignItems: "center" },
  noticeText: {
    color: "#FFF",
    textAlign: "center",
    paddingHorizontal: 24,
  },
  card: {
    backgroundColor: "rgba(226, 232, 240, 0.08)",
    borderRadius: 12,
    padding: 8,
    width: "100%",
    marginBottom: 16,
    maxWidth: 360,
  },
  question: {
    color: "#FFF",
    fontSize: 16,
    fontWeight: "600",
    marginBottom: 12,
  },
  statusRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginBottom: 12,
  },
  statusBtn: {
    backgroundColor: "rgba(226, 232, 240, 0.08)",
    borderRadius: 8,
    padding: 12,
    flex: 1,
    alignItems: "center",
    marginHorizontal: 4,
  },
  selected: { backgroundColor: "#2563EB" },
  disabledBtn: { opacity: 0.5 },
  statusLabel: { color: "#FFF", fontSize: 14, fontWeight: "600" },
  photoBtn: {
    backgroundColor: "#2563EB",
    padding: 12,
    borderRadius: 8,
    alignItems: "center",
    marginBottom: 8,
  },
  photoText: { color: "#FFF", fontWeight: "600" },
  photo: {
    width: 120,
    height: 120,
    borderRadius: 8,
    marginBottom: 8,
    alignSelf: "center",
    resizeMode: "cover",
  },
  noteInput: {
    backgroundColor: "rgba(226, 232, 240, 0.08)",
    color: "#FFF",
    borderRadius: 8,
    padding: 12,
    marginTop: 8,
    width: "100%",
  },
  submitBtn: {
    backgroundColor: "#FFF",
    padding: 16,
    borderRadius: 8,
    alignItems: "center",
    marginBottom: 32,
    width: "100%",
  },
  submitBtnDisabled: {
    opacity: 0.6,
  },
  submitText: { color: "#2563EB", fontWeight: "bold", fontSize: 16 },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 12,
  },
  headerTitle: {
    flex: 1,
    textAlign: "center",
    fontSize: 18,
    fontWeight: "700",
    color: "#fff",
  },
  topBtn: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
  },
  menuBtn: {
    backgroundColor: "#E2E8F0",
  },
  newBtn: {
    backgroundColor: "#fff",
  },
  topBtnText: { color: "#2563EB", fontWeight: "700" },
  errorText: {
    color: "#FFD4D4",
    backgroundColor: "rgba(226, 232, 240, 0.08)",
    padding: 12,
    borderRadius: 8,
    marginBottom: 16,
    width: "100%",
    textAlign: "center",
  },
  syncBanner: {
    width: "100%",
    borderRadius: 10,
    padding: 12,
    marginBottom: 16,
  },
  syncBannerPending: {
    backgroundColor: "rgba(226, 232, 240, 0.08)",
  },
  syncBannerError: {
    backgroundColor: "#7F1D1D",
  },
  syncBannerSuccess: {
    backgroundColor: "#22C55E",
  },
  syncBannerTitle: {
    color: "#FFF",
    fontWeight: "700",
    marginBottom: 4,
  },
  syncBannerMessage: {
    color: "#E2E8F0",
  },
  retryBtn: {
    marginTop: 8,
    alignSelf: "flex-start",
    backgroundColor: "#FFF",
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
  },
  retryText: {
    color: "#2563EB",
    fontWeight: "600",
  },
});

