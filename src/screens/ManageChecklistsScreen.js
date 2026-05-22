import React, {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  RefreshControl,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { Ionicons, MaterialCommunityIcons } from "@expo/vector-icons";
import api from "../api/api";
import { cacheService, CacheKeys } from "../services/cache";
import { EntityContext } from "../contexts/EntityContext";
import EntitySelector from "../components/EntitySelector";
import { extractListData, extractRecordData } from "../utils/apiResponse";
import { idsEqual, matchesCurrentEntity, resolveEntityId } from "../utils/entity";

const initialTemplateForm = { name: "", description: "" };
const initialQuestionForm = {
  text: "",
  order: "",
  require_photo_ok: false,
  require_photo_not_ok: true,
};

const getEntityId = (item) => resolveEntityId(item);

const getCacheScope = (entityId) => (entityId != null ? entityId : undefined);

const getQuestionsScope = (entityId, templateId) => [
  getCacheScope(entityId),
  templateId != null ? templateId : 'all',
];

const normalizeQuestionRecord = (item) => ({
  ...item,
  require_photo_ok: Boolean(item?.require_photo_ok),
  require_photo_not_ok: Boolean(item?.require_photo_not_ok),
});

export default function ManageChecklistsScreen() {
  const {
    isSuperAdmin,
    currentEntityId,
    entities,
    loadingEntities,
    setCurrentEntity,
    refreshEntities,
  } = useContext(EntityContext);
  const [templates, setTemplates] = useState([]);
  const [loadingTemplates, setLoadingTemplates] = useState(true);
  const [refreshingTemplates, setRefreshingTemplates] = useState(false);
  const [selectedTemplateId, setSelectedTemplateId] = useState(null);
  const [templateModalVisible, setTemplateModalVisible] = useState(false);
  const [templateForm, setTemplateForm] = useState(initialTemplateForm);
  const [templateMode, setTemplateMode] = useState("create");
  const [activeTemplate, setActiveTemplate] = useState(null);
  const [templateSaving, setTemplateSaving] = useState(false);
  const [templateError, setTemplateError] = useState("");

  const [questions, setQuestions] = useState([]);
  const [loadingQuestions, setLoadingQuestions] = useState(false);
  const [questionModalVisible, setQuestionModalVisible] = useState(false);
  const [questionMode, setQuestionMode] = useState("create");
  const [activeQuestion, setActiveQuestion] = useState(null);
  const [questionForm, setQuestionForm] = useState(initialQuestionForm);
  const [questionSaving, setQuestionSaving] = useState(false);
  const [questionError, setQuestionError] = useState("");
  const [updatingRequirement, setUpdatingRequirement] = useState(null);

  const availableEntities = useMemo(
    () => (Array.isArray(entities) ? entities : []),
    [entities]
  );

  const [selectedEntityId, setSelectedEntityId] = useState(
    currentEntityId ?? null
  );

  useEffect(() => {
    if (isSuperAdmin && availableEntities.length === 0 && !loadingEntities) {
      refreshEntities();
    }
  }, [isSuperAdmin, availableEntities, refreshEntities, loadingEntities]);

  useEffect(() => {
    setSelectedEntityId((prev) =>
      prev === currentEntityId ? prev : currentEntityId ?? null
    );
  }, [currentEntityId]);

  const resolvedEntityId = useMemo(() => {
    if (isSuperAdmin) {
      return selectedEntityId ?? currentEntityId ?? null;
    }
    return currentEntityId;
  }, [isSuperAdmin, selectedEntityId, currentEntityId]);

  const cacheScope = useMemo(() => getCacheScope(resolvedEntityId), [resolvedEntityId]);

  const handleSelectEntity = useCallback(
    (entityOption) => {
      if (!entityOption) return;
      const entityId = entityOption?.id ?? entityOption ?? null;
      setSelectedEntityId(entityId);
      const normalizedOption =
        typeof entityOption === "object"
          ? entityOption
          : availableEntities.find((item) => idsEqual(item?.id ?? item, entityId)) || {
              id: entityId,
            };
      setCurrentEntity(normalizedOption);
    },
    [availableEntities, setCurrentEntity]
  );

  const selectedTemplate = useMemo(
    () => templates.find((item) => item.id === selectedTemplateId) || null,
    [templates, selectedTemplateId]
  );

  const activeEntity = useMemo(() => {
    if (!resolvedEntityId) return null;
    return (
      availableEntities.find((item) => idsEqual(item?.id ?? item, resolvedEntityId)) ||
      null
    );
  }, [availableEntities, resolvedEntityId]);

  const templatesEmptyMessages = useMemo(() => {
    if (isSuperAdmin && !resolvedEntityId) {
      return {
        title: "Selecione uma entidade para visualizar os templates.",
        description:
          "Escolha uma entidade no topo para carregar os modelos disponíveis.",
      };
    }
    if (resolvedEntityId) {
      if (activeEntity?.name) {
        return {
          title: `Nenhum template cadastrado para ${activeEntity.name}.`,
          description:
            "Crie um template para começar a configurar as perguntas do checklist.",
        };
      }
      return {
        title: "Nenhum template cadastrado para a entidade selecionada.",
        description:
          "Crie um template para começar a configurar as perguntas do checklist.",
      };
    }
    return {
      title: "Nenhum template cadastrado ainda.",
      description:
        "Crie um template para começar a configurar as perguntas do checklist.",
    };
  }, [isSuperAdmin, resolvedEntityId, activeEntity]);

  useEffect(() => {
    let active = true;

    if (isSuperAdmin && !resolvedEntityId) {
      setTemplates([]);
      setSelectedTemplateId(null);
      setQuestions([]);
      return () => {
        active = false;
      };
    }

    (async () => {
      const cachedTemplates = await cacheService.getScoped(
        CacheKeys.CHECKLIST_TEMPLATES,
        cacheScope,
        []
      );

      if (!active) return;

      const list = Array.isArray(cachedTemplates) ? cachedTemplates : [];
      setTemplates(list);
      if (list.length) {
        setSelectedTemplateId((prev) => {
          if (prev && list.some((item) => item.id === prev)) {
            return prev;
          }
          return list[0].id;
        });
      }
    })();

    const unsubscribeTemplates = cacheService.subscribeScoped(
      CacheKeys.CHECKLIST_TEMPLATES,
      cacheScope,
      (value) => {
        if (!active) return;
        const list = Array.isArray(value) ? value : [];
        setTemplates(list);
        if (!list.length) {
          setSelectedTemplateId(null);
          return;
        }
        setSelectedTemplateId((prev) => {
          if (prev && list.some((item) => item.id === prev)) {
            return prev;
          }
          return list[0].id;
        });
      }
    );

    return () => {
      active = false;
      unsubscribeTemplates();
    };
  }, [cacheScope, isSuperAdmin, resolvedEntityId]);

  const fetchTemplates = useCallback(
    async ({ silent = false } = {}) => {
      const entityIdForRequest = resolvedEntityId;
      const scope = getCacheScope(entityIdForRequest);

      if (isSuperAdmin && !entityIdForRequest) {
        setTemplates([]);
        setSelectedTemplateId(null);
        setQuestions([]);
        if (silent) {
          setRefreshingTemplates(false);
        } else {
          setLoadingTemplates(false);
        }
        await cacheService.setScoped(CacheKeys.CHECKLIST_TEMPLATES, scope, []);
        return;
      }

      try {
        if (silent) {
          setRefreshingTemplates(true);
        } else {
          setLoadingTemplates(true);
        }
        const fetcher = async () => {
          const config = entityIdForRequest
            ? { params: { entity_id: entityIdForRequest } }
            : {};
          const response = await api.get("/checklist-templates", config);
          const data = extractListData(response, []);
          return entityIdForRequest
            ? data.filter((item) =>
                matchesCurrentEntity(item, entityIdForRequest, { allowMissing: true })
              )
            : data;
        };

        const data = await cacheService.syncScoped(
          CacheKeys.CHECKLIST_TEMPLATES,
          scope,
          fetcher,
          { fallbackToCache: true }
        );

        const list = Array.isArray(data)
          ? data
          : await cacheService.getScoped(CacheKeys.CHECKLIST_TEMPLATES, scope, []);

        const normalized = Array.isArray(list) ? list : [];
        setTemplates(normalized);
        if (!normalized.length) {
          setSelectedTemplateId(null);
          setQuestions([]);
        } else if (!normalized.some((item) => item.id === selectedTemplateId)) {
          setSelectedTemplateId(normalized[0].id);
        }
      } catch (error) {
        console.error("Erro ao carregar templates", error);
        const cached = await cacheService.getScoped(
          CacheKeys.CHECKLIST_TEMPLATES,
          scope,
          []
        );
        const normalized = Array.isArray(cached) ? cached : [];
        setTemplates(normalized);
        if (!normalized.length) {
          setSelectedTemplateId(null);
        } else if (!normalized.some((item) => item.id === selectedTemplateId)) {
          setSelectedTemplateId(normalized[0].id);
        }
        const message =
          error.response?.data?.message ||
          "Não foi possível carregar os templates de checklist.";
        Alert.alert("Erro", message);
      } finally {
        if (silent) {
          setRefreshingTemplates(false);
        } else {
          setLoadingTemplates(false);
        }
      }
    },
    [isSuperAdmin, resolvedEntityId, selectedTemplateId]
  );

  const fetchQuestions = useCallback(
    async (templateId) => {
      if (!templateId) {
        setQuestions([]);
        return;
      }

      const entityIdForRequest = resolvedEntityId;
      const scope = getQuestionsScope(entityIdForRequest, templateId);
      if (isSuperAdmin && !entityIdForRequest) {
        setQuestions([]);
        setLoadingQuestions(false);
        await cacheService.setScoped(CacheKeys.CHECKLIST_QUESTIONS, scope, []);
        return;
      }

      const params = { template_id: templateId };
      if (entityIdForRequest) {
        params.entity_id = entityIdForRequest;
      }

      try {
        setLoadingQuestions(true);
        const fetcher = async () => {
          const response = await api.get("/questions", { params });
          const data = extractListData(response, []);
          return data.map((item) => normalizeQuestionRecord(item));
        };

        const data = await cacheService.syncScoped(
          CacheKeys.CHECKLIST_QUESTIONS,
          scope,
          fetcher,
          { fallbackToCache: true }
        );

        if (Array.isArray(data)) {
          setQuestions(data.map((item) => normalizeQuestionRecord(item)));
        } else {
          const cached = await cacheService.getScoped(
            CacheKeys.CHECKLIST_QUESTIONS,
            scope,
            []
          );
          const normalized = Array.isArray(cached)
            ? cached.map((item) => normalizeQuestionRecord(item))
            : [];
          setQuestions(normalized);
        }
      } catch (error) {
        console.error("Erro ao carregar perguntas", error);
        const cached = await cacheService.getScoped(
          CacheKeys.CHECKLIST_QUESTIONS,
          scope,
          []
        );
        const normalized = Array.isArray(cached)
          ? cached.map((item) => normalizeQuestionRecord(item))
          : [];
        setQuestions(normalized);
        const message =
          error.response?.data?.message ||
          "Não foi possível carregar as perguntas deste template.";
        Alert.alert("Erro", message);
      } finally {
        setLoadingQuestions(false);
      }
    },
    [isSuperAdmin, resolvedEntityId]
  );

  useEffect(() => {
    if (!selectedTemplateId) {
      setQuestions([]);
      return undefined;
    }

    let active = true;
    const scope = getQuestionsScope(resolvedEntityId, selectedTemplateId);

    (async () => {
      const cachedQuestions = await cacheService.getScoped(
        CacheKeys.CHECKLIST_QUESTIONS,
        scope,
        []
      );

      if (!active) return;

      const list = Array.isArray(cachedQuestions)
        ? cachedQuestions.map((item) => normalizeQuestionRecord(item))
        : [];
      setQuestions(list);
    })();

    const unsubscribe = cacheService.subscribeScoped(
      CacheKeys.CHECKLIST_QUESTIONS,
      scope,
      (value) => {
        if (!active) return;
        const list = Array.isArray(value)
          ? value.map((item) => normalizeQuestionRecord(item))
          : [];
        setQuestions(list);
      }
    );

    return () => {
      active = false;
      unsubscribe();
    };
  }, [resolvedEntityId, selectedTemplateId]);

  useEffect(() => {
    if (isSuperAdmin && !resolvedEntityId) {
      cacheService.stopPeriodicSync(
        cacheService.buildScopedKey(
          CacheKeys.CHECKLIST_TEMPLATES,
          getCacheScope(null)
        )
      );
      return undefined;
    }

    const entityIdForRequest = resolvedEntityId;
    const scope = getCacheScope(entityIdForRequest);

    const templateFetcher = async () => {
      const config = entityIdForRequest
        ? { params: { entity_id: entityIdForRequest } }
        : {};
      const response = await api.get("/checklist-templates", config);
      const data = extractListData(response, []);
      return entityIdForRequest
        ? data.filter((item) =>
            matchesCurrentEntity(item, entityIdForRequest, { allowMissing: true })
          )
        : data;
    };

    const stopTemplates = cacheService.startScopedPeriodicSync(
      CacheKeys.CHECKLIST_TEMPLATES,
      scope,
      templateFetcher,
      { interval: 10 * 60 * 1000 }
    );

    return () => {
      stopTemplates?.();
    };
  }, [isSuperAdmin, resolvedEntityId]);

  useEffect(() => {
    if (!selectedTemplateId) {
      return undefined;
    }

    if (isSuperAdmin && !resolvedEntityId) {
      cacheService.stopPeriodicSync(
        cacheService.buildScopedKey(
          CacheKeys.CHECKLIST_QUESTIONS,
          getQuestionsScope(null, selectedTemplateId)
        )
      );
      return undefined;
    }

    const entityIdForRequest = resolvedEntityId;
    const scope = getQuestionsScope(entityIdForRequest, selectedTemplateId);

    const questionFetcher = async () => {
      const params = { template_id: selectedTemplateId };
      if (entityIdForRequest) {
        params.entity_id = entityIdForRequest;
      }
      const response = await api.get("/questions", { params });
      const data = extractListData(response, []);
      return data.map((item) => normalizeQuestionRecord(item));
    };

    const stopQuestions = cacheService.startScopedPeriodicSync(
      CacheKeys.CHECKLIST_QUESTIONS,
      scope,
      questionFetcher,
      { interval: 5 * 60 * 1000 }
    );

    return () => {
      stopQuestions?.();
    };
  }, [isSuperAdmin, resolvedEntityId, selectedTemplateId]);

  useEffect(() => {
    fetchTemplates();
  }, [fetchTemplates]);

  useEffect(() => {
    if (selectedTemplateId) {
      fetchQuestions(selectedTemplateId);
    } else {
      setQuestions([]);
    }
  }, [selectedTemplateId, fetchQuestions]);

  const openCreateTemplateModal = () => {
    if (isSuperAdmin && !resolvedEntityId) {
      Alert.alert(
        "Selecione uma entidade",
        "Escolha uma entidade antes de cadastrar um template."
      );
      return;
    }
    setTemplateMode("create");
    setActiveTemplate(null);
    setTemplateForm(initialTemplateForm);
    setTemplateError("");
    setTemplateModalVisible(true);
  };

  const openEditTemplateModal = (template) => {
    const templateEntityId = getEntityId(template);
    if (templateEntityId && resolvedEntityId && !idsEqual(templateEntityId, resolvedEntityId)) {
      Alert.alert(
        "Entidade diferente",
        "Este template pertence a outra entidade e não pode ser editado."
      );
      return;
    }
    setTemplateMode("edit");
    setActiveTemplate(template);
    setTemplateForm({
      name: template.name || "",
      description: template.description || "",
    });
    setTemplateError("");
    setTemplateModalVisible(true);
  };

  const closeTemplateModal = () => {
    setTemplateModalVisible(false);
    setTemplateSaving(false);
    setTemplateError("");
    setTemplateForm(initialTemplateForm);
    setActiveTemplate(null);
  };

  const handleSubmitTemplate = async () => {
    if (!resolvedEntityId) {
      setTemplateError("Selecione uma entidade para salvar o template.");
      return;
    }

    const payload = {
      name: templateForm.name.trim(),
      description: templateForm.description.trim(),
      entity_id: resolvedEntityId,
    };

    if (!payload.name) {
      setTemplateError("Informe o nome do template.");
      return;
    }

    setTemplateSaving(true);
    try {
      if (templateMode === "create") {
        const response = await api.post("/checklist-templates", payload);
        const created = extractRecordData(response, payload, [
          "checklist_template",
          "template",
        ]);
        const normalizedCreated = {
          ...created,
          entity_id: getEntityId(created) ?? resolvedEntityId,
        };
        setTemplates((prev) => {
          const next = [normalizedCreated, ...prev];
          cacheService.setScoped(
            CacheKeys.CHECKLIST_TEMPLATES,
            cacheScope,
            next
          );
          return next;
        });
        setSelectedTemplateId(normalizedCreated.id);
        Alert.alert("Sucesso", "Template criado com sucesso.");
      } else if (activeTemplate) {
        await api.put(`/checklist-templates/${activeTemplate.id}`, payload);
        setTemplates((prev) => {
          const next = prev.map((item) =>
            item.id === activeTemplate.id
              ? { ...item, ...payload, entity_id: resolvedEntityId }
              : item
          );
          cacheService.setScoped(
            CacheKeys.CHECKLIST_TEMPLATES,
            cacheScope,
            next
          );
          return next;
        });
        Alert.alert("Sucesso", "Template atualizado com sucesso.");
      }
      closeTemplateModal();
    } catch (error) {
      console.error("Erro ao salvar template", error);
      const message =
        error.response?.data?.message ||
        "Não foi possível salvar o template. Tente novamente.";
      setTemplateError(message);
    } finally {
      setTemplateSaving(false);
    }
  };

  const handleDeleteTemplate = (template) => {
    Alert.alert(
      "Excluir template",
      `Tem certeza que deseja excluir o template "${template.name}"? Todas as perguntas relacionadas serão removidas.`,
      [
        { text: "Cancelar", style: "cancel" },
        {
          text: "Excluir",
          style: "destructive",
          onPress: async () => {
            try {
              const config = {};
              if (resolvedEntityId) {
                config.params = { entity_id: resolvedEntityId };
              }
              await api.delete(`/checklist-templates/${template.id}`, config);
              const updatedTemplates = templates.filter(
                (item) => item.id !== template.id
              );
              setTemplates(updatedTemplates);
              cacheService.setScoped(
                CacheKeys.CHECKLIST_TEMPLATES,
                cacheScope,
                updatedTemplates
              );
              cacheService.removeScoped(
                CacheKeys.CHECKLIST_QUESTIONS,
                getQuestionsScope(resolvedEntityId, template.id)
              );
              if (selectedTemplateId === template.id) {
                const nextTemplate = updatedTemplates[0];
                setSelectedTemplateId(nextTemplate?.id || null);
                if (!nextTemplate) {
                  setQuestions([]);
                }
              }
              Alert.alert("Sucesso", "Template excluído com sucesso.");
            } catch (error) {
              console.error("Erro ao excluir template", error);
              const message =
                error.response?.data?.message ||
                "Não foi possível excluir o template.";
              Alert.alert("Erro", message);
            }
          },
        },
      ]
    );
  };

  const openCreateQuestionModal = () => {
    if (!selectedTemplateId) {
      Alert.alert(
        "Selecione um template",
        "Escolha um template antes de adicionar perguntas."
      );
      return;
    }
    setQuestionMode("create");
    setActiveQuestion(null);
    setQuestionForm({ ...initialQuestionForm });
    setQuestionError("");
    setQuestionModalVisible(true);
  };

  const openEditQuestionModal = (question) => {
    setQuestionMode("edit");
    setActiveQuestion(question);
    setQuestionForm({
      text: question.text || "",
      order: question.order ? String(question.order) : "",
      require_photo_ok: Boolean(question.require_photo_ok),
      require_photo_not_ok: Boolean(question.require_photo_not_ok),
    });
    setQuestionError("");
    setQuestionModalVisible(true);
  };

  const closeQuestionModal = () => {
    setQuestionModalVisible(false);
    setQuestionSaving(false);
    setQuestionError("");
    setQuestionForm({ ...initialQuestionForm });
    setActiveQuestion(null);
  };

  const handleSubmitQuestion = async () => {
    if (!resolvedEntityId) {
      setQuestionError("Selecione uma entidade para salvar a pergunta.");
      return;
    }

    const payload = {
      text: questionForm.text.trim(),
      require_photo_ok: Boolean(questionForm.require_photo_ok),
      require_photo_not_ok: Boolean(questionForm.require_photo_not_ok),
      entity_id: resolvedEntityId,
    };

    if (!payload.text) {
      setQuestionError("Informe o texto da pergunta.");
      return;
    }

    if (questionForm.order) {
      const orderValue = Number(questionForm.order);
      if (Number.isNaN(orderValue)) {
        setQuestionError("A ordem deve ser um número válido.");
        return;
      }
      payload.order = orderValue;
    }

    setQuestionSaving(true);
    try {
      if (questionMode === "create") {
        const response = await api.post("/questions", {
          ...payload,
          checklist_template_id: selectedTemplateId,
        });
        const createdResponse = extractRecordData(response, payload, ["question"]);
        const created = {
          ...createdResponse,
          entity_id: getEntityId(createdResponse) ?? resolvedEntityId,
          require_photo_ok: Boolean(
            createdResponse?.require_photo_ok ?? payload.require_photo_ok
          ),
          require_photo_not_ok: Boolean(
            createdResponse?.require_photo_not_ok ?? payload.require_photo_not_ok
          ),
        };
        setQuestions((prev) => {
          const next = [...prev, created];
          cacheService.setScoped(
            CacheKeys.CHECKLIST_QUESTIONS,
            getQuestionsScope(resolvedEntityId, selectedTemplateId),
            next
          );
          return next;
        });
        Alert.alert("Sucesso", "Pergunta criada com sucesso.");
      } else if (activeQuestion) {
        await api.put(`/questions/${activeQuestion.id}`, payload);
        setQuestions((prev) => {
          const next = prev.map((item) =>
            item.id === activeQuestion.id
              ? {
                  ...item,
                  ...payload,
                }
              : item
          );
          cacheService.setScoped(
            CacheKeys.CHECKLIST_QUESTIONS,
            getQuestionsScope(resolvedEntityId, selectedTemplateId),
            next
          );
          return next;
        });
        Alert.alert("Sucesso", "Pergunta atualizada com sucesso.");
      }
      closeQuestionModal();
    } catch (error) {
      console.error("Erro ao salvar pergunta", error);
      const message =
        error.response?.data?.message ||
        "Não foi possível salvar a pergunta. Tente novamente.";
      setQuestionError(message);
    } finally {
      setQuestionSaving(false);
    }
  };

  const handleDeleteQuestion = (question) => {
    Alert.alert(
      "Excluir pergunta",
      `Deseja realmente excluir a pergunta "${question.text}"?`,
      [
        { text: "Cancelar", style: "cancel" },
        {
          text: "Excluir",
          style: "destructive",
          onPress: async () => {
            try {
              const config = {};
              if (resolvedEntityId) {
                config.params = { entity_id: resolvedEntityId };
              }
              await api.delete(`/questions/${question.id}`, config);
              setQuestions((prev) => {
                const next = prev.filter((item) => item.id !== question.id);
                cacheService.setScoped(
                  CacheKeys.CHECKLIST_QUESTIONS,
                  getQuestionsScope(resolvedEntityId, selectedTemplateId),
                  next
                );
                return next;
              });
              Alert.alert("Sucesso", "Pergunta excluída.");
            } catch (error) {
              console.error("Erro ao excluir pergunta", error);
              const message =
                error.response?.data?.message ||
                "Não foi possível excluir a pergunta.";
              Alert.alert("Erro", message);
            }
          },
        },
      ]
    );
  };

  const handleToggleRequirement = async (question, field, value) => {
    const cacheKey = `${question.id}-${field}`;
    const previousValue = question[field];
    setQuestions((prev) => {
      const next = prev.map((item) =>
        item.id === question.id ? { ...item, [field]: value } : item
      );
      cacheService.setScoped(
        CacheKeys.CHECKLIST_QUESTIONS,
        getQuestionsScope(resolvedEntityId, selectedTemplateId),
        next
      );
      return next;
    });
    setUpdatingRequirement(cacheKey);
    try {
      const payload = { [field]: value };
      if (resolvedEntityId) {
        payload.entity_id = resolvedEntityId;
      }
      await api.put(`/questions/${question.id}`, payload);
    } catch (error) {
      console.error("Erro ao atualizar requisito de foto", error);
      const message =
        error.response?.data?.message ||
        "Não foi possível atualizar a exigência de foto.";
      Alert.alert("Erro", message);
      setQuestions((prev) => {
        const next = prev.map((item) =>
          item.id === question.id ? { ...item, [field]: previousValue } : item
        );
        cacheService.setScoped(
          CacheKeys.CHECKLIST_QUESTIONS,
          getQuestionsScope(resolvedEntityId, selectedTemplateId),
          next
        );
        return next;
      });
    } finally {
      setUpdatingRequirement(null);
    }
  };

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={styles.scrollContent}
        refreshControl={
          <RefreshControl
            refreshing={refreshingTemplates}
            onRefresh={() => fetchTemplates({ silent: true })}
            colors={Platform.OS === "android" ? ["#2563EB"] : undefined}
            tintColor="#2563EB"
          />
        }
      >
        <View style={styles.header}>
          <View>
            <Text style={styles.title}>Gerenciar Checklists</Text>
            <Text style={styles.subtitle}>
              Organize templates e perguntas utilizadas na inspeção da frota.
            </Text>
          </View>
        </View>

        {isSuperAdmin && (
          <View style={styles.entityFilter}>
            <Text style={styles.entityFilterLabel}>Filtrar por entidade</Text>
            <EntitySelector
              entities={availableEntities}
              selectedEntity={activeEntity}
              onSelectEntity={handleSelectEntity}
              loading={loadingEntities}
              inputContainerStyle={styles.entitySelectorInput}
              dropdownStyle={styles.entitySelectorDropdown}
            />
          </View>
        )}

        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <Text style={styles.sectionTitle}>Templates cadastrados</Text>
            <TouchableOpacity onPress={() => fetchTemplates({ silent: true })}>
              <MaterialCommunityIcons
                name="refresh"
                size={22}
                color="#2563EB"
              />
            </TouchableOpacity>
          </View>
          <View style={styles.sectionHeader}>
            <TouchableOpacity
              style={[
                styles.primaryButton,
                isSuperAdmin && !resolvedEntityId && styles.primaryButtonDisabled,
              ]}
              onPress={openCreateTemplateModal}
              disabled={isSuperAdmin && !resolvedEntityId}
            >
              <Ionicons
                name="add"
                size={20}
                color="#FFF"
                style={{ marginRight: 6 }}
              />
              <Text style={styles.primaryButtonText}>Novo template</Text>
            </TouchableOpacity>
          </View>

          {loadingTemplates ? (
            <View style={styles.loaderBox}>
              <ActivityIndicator size="small" color="#2563EB" />
              <Text style={styles.loaderText}>Carregando templates...</Text>
            </View>
          ) : templates.length ? (
            templates.map((template) => {
              const isSelected = selectedTemplateId === template.id;
              return (
                <TouchableOpacity
                  key={template.id}
                  activeOpacity={0.8}
                  onPress={() => setSelectedTemplateId(template.id)}
                  style={[
                    styles.templateCard,
                    isSelected && styles.templateCardSelected,
                  ]}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={styles.templateName}>{template.name}</Text>
                    {!!template.description && (
                      <Text style={styles.templateDescription}>
                        {template.description}
                      </Text>
                    )}
                    {isSelected && (
                      <Text style={styles.templateBadge}>
                        {questions.length} pergunta
                        {questions.length === 1 ? "" : "s"}
                      </Text>
                    )}
                  </View>
                  <View style={styles.templateActions}>
                    <TouchableOpacity
                      style={styles.iconButton}
                      onPress={() => openEditTemplateModal(template)}
                    >
                      <Ionicons
                        name="create-outline"
                        size={20}
                        color="#2563EB"
                      />
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[styles.iconButton, styles.deleteButton]}
                      onPress={() => handleDeleteTemplate(template)}
                    >
                      <Ionicons
                        name="trash-outline"
                        size={20}
                        color="#DC2626"
                      />
                    </TouchableOpacity>
                  </View>
                </TouchableOpacity>
              );
            })
          ) : (
            <View style={styles.emptyBox}>
              <Text style={styles.emptyText}>{templatesEmptyMessages.title}</Text>
              <Text style={styles.emptySubtext}>{templatesEmptyMessages.description}</Text>
            </View>
          )}
        </View>

        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <Text style={styles.sectionTitle}>Perguntas do template</Text>
          </View>

          <View style={styles.sectionHeader}>
            <TouchableOpacity
              style={[
                styles.primaryButton,
                !selectedTemplateId && styles.primaryButtonDisabled,
              ]}
              onPress={openCreateQuestionModal}
              disabled={!selectedTemplateId}
            >
              <Ionicons
                name="add"
                size={20}
                color="#FFF"
                style={{ marginRight: 6 }}
              />
              <Text style={styles.primaryButtonText}>Nova pergunta</Text>
            </TouchableOpacity>

          </View>

          {!selectedTemplate ? (
            <View style={styles.emptyBox}>
              <Text style={styles.emptyText}>
                Selecione um template para visualizar as perguntas.
              </Text>
            </View>
          ) : loadingQuestions ? (
            <View style={styles.loaderBox}>
              <ActivityIndicator size="small" color="#2563EB" />
              <Text style={styles.loaderText}>Carregando perguntas...</Text>
            </View>
          ) : questions.length ? (
            questions
              .slice()
              .sort((a, b) => (a.order || 0) - (b.order || 0))
              .map((question) => {
                const updatingOk =
                  updatingRequirement === `${question.id}-require_photo_ok`;
                const updatingNotOk =
                  updatingRequirement === `${question.id}-require_photo_not_ok`;
                return (
                  <View key={question.id} style={styles.questionCard}>
                    <View style={styles.questionHeader}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.questionTitle}>
                          {question.order ? `${question.order}. ` : ""}
                          {question.text}
                        </Text>
                        <View style={styles.requirementsRow}>
                          <View style={styles.requirementItem}>
                            <Text style={styles.requirementLabel}>
                              Foto quando OK
                            </Text>
                            <Switch
                              value={Boolean(question.require_photo_ok)}
                              onValueChange={(value) =>
                                handleToggleRequirement(
                                  question,
                                  "require_photo_ok",
                                  value
                                )
                              }
                              trackColor={{ false: "#94A3B8", true: "#2563EB" }}
                              thumbColor={
                                Boolean(question.require_photo_ok)
                                  ? "#fff"
                                  : "#E2E8F0"
                              }
                              disabled={updatingOk}
                            />
                          </View>
                        </View>
                        <View style={styles.requirementsRow}>
                          <View style={styles.requirementItem}>
                            <Text style={styles.requirementLabel}>
                              Foto quando não OK
                            </Text>
                            <Switch
                              value={Boolean(question.require_photo_not_ok)}
                              onValueChange={(value) =>
                                handleToggleRequirement(
                                  question,
                                  "require_photo_not_ok",
                                  value
                                )
                              }
                              trackColor={{ false: "#94A3B8", true: "#2563EB" }}
                              thumbColor={
                                Boolean(question.require_photo_not_ok)
                                  ? "#fff"
                                  : "#E2E8F0"
                              }
                              disabled={updatingNotOk}
                            />
                          </View>

                        </View>
                      </View>
                      <View style={styles.questionActions}>
                        <TouchableOpacity
                          style={styles.iconButton}
                          onPress={() => openEditQuestionModal(question)}
                        >
                          <Ionicons
                            name="create-outline"
                            size={20}
                            color="#2563EB"
                          />
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={[styles.iconButton, styles.deleteButton]}
                          onPress={() => handleDeleteQuestion(question)}
                        >
                          <Ionicons
                            name="trash-outline"
                            size={20}
                            color="#DC2626"
                          />
                        </TouchableOpacity>
                      </View>
                    </View>
                  </View>
                );
              })
          ) : (
            <View style={styles.emptyBox}>
              <Text style={styles.emptyText}>
                Nenhuma pergunta cadastrada neste template.
              </Text>
              <Text style={styles.emptySubtext}>
                Adicione perguntas para orientar o preenchimento do checklist.
              </Text>
            </View>
          )}
        </View>
      </ScrollView>

      <Modal
        visible={templateModalVisible}
        animationType="slide"
        transparent
        onRequestClose={closeTemplateModal}
      >
        <View style={styles.modalOverlay}>
          <KeyboardAvoidingView
            style={styles.modalCard}
            behavior={Platform.OS === "ios" ? "padding" : undefined}
          >
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>
                {templateMode === "create"
                  ? "Novo template"
                  : "Editar template"}
              </Text>
              <TouchableOpacity onPress={closeTemplateModal}>
                <Ionicons name="close" size={24} color="#0F172A" />
              </TouchableOpacity>
            </View>
            <ScrollView>
              <View style={styles.modalBody}>
                {templateError ? (
                  <Text style={styles.errorText}>{templateError}</Text>
                ) : null}
                <Text style={styles.inputLabel}>Nome</Text>
                <TextInput
                  style={styles.input}
                  placeholder="Ex: Checklist de Saída"
                  placeholderTextColor="#94A3B8"
                  value={templateForm.name}
                  onChangeText={(text) =>
                    setTemplateForm((prev) => ({ ...prev, name: text }))
                  }
                />
                <Text style={styles.inputLabel}>Descrição</Text>
                <TextInput
                  style={[styles.input, styles.inputMultiline]}
                  placeholder="Descreva quando este template deve ser utilizado"
                  placeholderTextColor="#94A3B8"
                  value={templateForm.description}
                  onChangeText={(text) =>
                    setTemplateForm((prev) => ({ ...prev, description: text }))
                  }
                  multiline
                  numberOfLines={3}
                  textAlignVertical="top"
                />
              </View>
            </ScrollView>
            <View style={styles.modalFooter}>
              <TouchableOpacity
                style={styles.secondaryButton}
                onPress={closeTemplateModal}
              >
                <Text style={styles.secondaryButtonText}>Cancelar</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[
                  styles.primaryButton,
                  templateSaving && styles.primaryButtonDisabled,
                ]}
                onPress={handleSubmitTemplate}
                disabled={templateSaving}
              >
                {templateSaving ? (
                  <ActivityIndicator size="small" color="#FFF" />
                ) : (
                  <Text style={styles.primaryButtonText}>Salvar</Text>
                )}
              </TouchableOpacity>
            </View>
          </KeyboardAvoidingView>
        </View>
      </Modal>

      <Modal
        visible={questionModalVisible}
        animationType="slide"
        transparent
        onRequestClose={closeQuestionModal}
      >
        <View style={styles.modalOverlay}>
          <KeyboardAvoidingView
            style={styles.modalCard}
            behavior={Platform.OS === "ios" ? "padding" : undefined}
          >
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>
                {questionMode === "create"
                  ? "Nova pergunta"
                  : "Editar pergunta"}
              </Text>
              <TouchableOpacity onPress={closeQuestionModal}>
                <Ionicons name="close" size={24} color="#0F172A" />
              </TouchableOpacity>
            </View>
            <ScrollView>
              <View style={styles.modalBody}>
                {questionError ? (
                  <Text style={styles.errorText}>{questionError}</Text>
                ) : null}
                <Text style={styles.inputLabel}>Texto da pergunta</Text>
                <TextInput
                  style={[styles.input, styles.inputMultiline]}
                  placeholder="Ex: Estado geral dos pneus"
                  placeholderTextColor="#94A3B8"
                  value={questionForm.text}
                  onChangeText={(text) =>
                    setQuestionForm((prev) => ({ ...prev, text }))
                  }
                  multiline
                  numberOfLines={3}
                  textAlignVertical="top"
                />
                <Text style={styles.inputLabel}>Ordem (opcional)</Text>
                <TextInput
                  style={styles.input}
                  placeholder="Informe a ordem de apresentação"
                  placeholderTextColor="#94A3B8"
                  keyboardType="number-pad"
                  value={questionForm.order}
                  onChangeText={(text) =>
                    setQuestionForm((prev) => ({
                      ...prev,
                      order: text.replace(/[^0-9]/g, ""),
                    }))
                  }
                />
                <View style={styles.modalSwitchRow}>
                  <View style={styles.modalSwitchItem}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.switchLabel}>
                        Exigir foto quando resposta for OK
                      </Text>
                      <Text style={styles.switchHint}>
                        Ative quando deseja registro fotográfico mesmo em
                        condições ideais.
                      </Text>
                    </View>
                    <Switch
                      value={Boolean(questionForm.require_photo_ok)}
                      onValueChange={(value) =>
                        setQuestionForm((prev) => ({
                          ...prev,
                          require_photo_ok: value,
                        }))
                      }
                      trackColor={{ false: "#94A3B8", true: "#2563EB" }}
                    />
                  </View>
                  <View style={styles.modalSwitchItem}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.switchLabel}>
                        Exigir foto quando resposta for NÃO OK
                      </Text>
                      <Text style={styles.switchHint}>
                        Indicado para itens críticos que necessitam comprovação
                        de problemas.
                      </Text>
                    </View>
                    <Switch
                      value={Boolean(questionForm.require_photo_not_ok)}
                      onValueChange={(value) =>
                        setQuestionForm((prev) => ({
                          ...prev,
                          require_photo_not_ok: value,
                        }))
                      }
                      trackColor={{ false: "#94A3B8", true: "#2563EB" }}
                    />
                  </View>
                </View>
              </View>
            </ScrollView>
            <View style={styles.modalFooter}>
              <TouchableOpacity
                style={styles.secondaryButton}
                onPress={closeQuestionModal}
              >
                <Text style={styles.secondaryButtonText}>Cancelar</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[
                  styles.primaryButton,
                  questionSaving && styles.primaryButtonDisabled,
                ]}
                onPress={handleSubmitQuestion}
                disabled={questionSaving}
              >
                {questionSaving ? (
                  <ActivityIndicator size="small" color="#FFF" />
                ) : (
                  <Text style={styles.primaryButtonText}>Salvar</Text>
                )}
              </TouchableOpacity>
            </View>
          </KeyboardAvoidingView>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#E2E8F0",
  },
  scrollContent: {
    padding: 24,
    paddingBottom: 48,
  },
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 24,
  },
  title: {
    fontSize: 24,
    fontWeight: "700",
    color: "#0F172A",
    marginBottom: 4,
  },
  subtitle: {
    fontSize: 15,
    color: "#94A3B8",
  },
  entityFilter: {
    marginBottom: 24,
  },
  entityFilterLabel: {
    fontSize: 14,
    color: "#0F172A",
    fontWeight: "600",
    marginBottom: 8,
  },
  entitySelectorInput: {
    backgroundColor: "#FFF",
    borderColor: "#E2E8F0",
  },
  entitySelectorDropdown: {
    borderColor: "#E2E8F0",
  },
  primaryButton: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#2563EB",
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 12,
  },
  primaryButtonDisabled: {
    opacity: 0.5,
  },
  primaryButtonText: {
    color: "#FFF",
    fontWeight: "600",
    fontSize: 15,
  },
  section: {
    backgroundColor: "#FFF",
    borderRadius: 18,
    padding: 20,
    marginBottom: 24,
    shadowColor: "#0F172A",
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.08,
    shadowRadius: 12,
    elevation: 4,
  },
  sectionHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 16,
  },
  sectionTitle: {
    fontSize: 18,
    fontWeight: "700",
    color: "#0F172A",
  },
  loaderBox: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 8,
  },
  loaderText: {
    marginLeft: 8,
    color: "#94A3B8",
  },
  templateCard: {
    flexDirection: "row",
    alignItems: "flex-start",
    padding: 16,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "#E2E8F0",
    marginBottom: 12,
    backgroundColor: "#E2E8F0",
  },
  templateCardSelected: {
    borderColor: "#2563EB",
    backgroundColor: "#E2E8F0",
  },
  templateName: {
    fontSize: 16,
    fontWeight: "700",
    color: "#0F172A",
    marginBottom: 4,
  },
  templateDescription: {
    fontSize: 14,
    color: "#94A3B8",
    marginBottom: 8,
  },
  templateBadge: {
    fontSize: 12,
    fontWeight: "600",
    color: "#2563EB",
    backgroundColor: "#E2E8F0",
    alignSelf: "flex-start",
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 999,
  },
  templateActions: {
    flexDirection: "row",
    marginLeft: 12,
  },
  iconButton: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: "#E2E8F0",
    alignItems: "center",
    justifyContent: "center",
    marginLeft: 8,
  },
  deleteButton: {
    backgroundColor: "#FCE8EE",
  },
  emptyBox: {
    paddingVertical: 16,
    alignItems: "flex-start",
  },
  emptyText: {
    fontSize: 15,
    fontWeight: "600",
    color: "#0F172A",
    marginBottom: 4,
  },
  emptySubtext: {
    fontSize: 13,
    color: "#94A3B8",
  },
  questionCard: {
    padding: 16,
    borderWidth: 1,
    borderColor: "#E2E8F0",
    borderRadius: 16,
    backgroundColor: "#E2E8F0",
    marginBottom: 12,
  },
  questionHeader: {
    flexDirection: "row",
    alignItems: "flex-start",
  },
  questionTitle: {
    fontSize: 15,
    fontWeight: "600",
    color: "#0F172A",
    marginBottom: 12,
  },
  requirementsRow: {
    flexDirection: "row",
    paddingTop: 4,
    justifyContent: "space-between",
    // flex: 1,
    width: "100%",
  },
  requirementItem: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: "#FFF",
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginRight: 8,
    flex: 1,
    width: "100%",
  },
  requirementLabel: {
    fontSize: 13,
    fontWeight: "500",
    color: "#94A3B8",
    marginRight: 8,
  },
  questionActions: {
    flexDirection: "row",
    marginLeft: 12,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: "rgba(15, 23, 42, 0.4)",
    padding: 24,
    justifyContent: "center",
  },
  modalCard: {
    backgroundColor: "#FFF",
    borderRadius: 20,
    paddingVertical: 8,
    maxHeight: "90%",
  },
  modalHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: 20,
    paddingVertical: 12,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: "700",
    color: "#0F172A",
  },
  modalBody: {
    paddingHorizontal: 20,
    paddingBottom: 12,
  },
  modalFooter: {
    flexDirection: "row",
    justifyContent: "flex-end",
    padding: 20,
  },
  secondaryButton: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: "#E2E8F0",
    marginRight: 12,
  },
  secondaryButtonText: {
    color: "#2563EB",
    fontWeight: "600",
  },
  inputLabel: {
    fontSize: 13,
    fontWeight: "600",
    color: "#94A3B8",
    marginBottom: 6,
    marginTop: 12,
  },
  input: {
    borderWidth: 1,
    borderColor: "#94A3B8",
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 14,
    color: "#0F172A",
    backgroundColor: "#E2E8F0",
  },
  inputMultiline: {
    minHeight: 96,
  },
  modalSwitchRow: {
    marginTop: 16,
  },
  modalSwitchItem: {
    flexDirection: "row",
    alignItems: "flex-start",
    backgroundColor: "#E2E8F0",
    borderRadius: 14,
    padding: 14,
    marginBottom: 12,
  },
  switchLabel: {
    fontSize: 14,
    fontWeight: "600",
    color: "#0F172A",
    marginBottom: 4,
  },
  switchHint: {
    fontSize: 12,
    color: "#94A3B8",
    lineHeight: 18,
  },
  errorText: {
    backgroundColor: "#FCE8EE",
    color: "#DC2626",
    padding: 10,
    borderRadius: 10,
    marginBottom: 12,
    fontSize: 13,
    fontWeight: "500",
  },
});
