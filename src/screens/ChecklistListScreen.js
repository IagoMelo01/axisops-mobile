// src/screens/ChecklistListScreen.js
import React, { useEffect, useState, useContext, useMemo } from "react";
import {
  View,
  Text,
  FlatList,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
} from "react-native";
import { AuthContext } from "../contexts/AuthContext";
import { EntityContext } from "../contexts/EntityContext";
import { useSync } from "../contexts/SyncContext";
import api from "../api/api";
import { appendEntityParam, requireEntitySelection } from "../utils/entity";
import sessionStore from "../services/offlineChecklists/sessionStore";
// Se você estiver usando o wrapper de área segura, pode trocar <View> por <Screen>
// import Screen from "../components/Screen";

const normalizeStatusKey = (status) =>
  String(status || "")
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, "_");

const getChecklistStatusPresentation = (status) => {
  const label = status == null || status === "" ? "—" : String(status);
  const key = normalizeStatusKey(label);

  if (key === "NOT_OK" || key === "NAO_OK" || key === "NÃO_OK") {
    return { label: "não ok", tone: "warning" };
  }

  if (key === "DAMAGED") {
    return { label: "danificado", tone: "danger" };
  }

  if (key === "PENDING" || key === "OFFLINE" || key === "ENVIANDO") {
    return { label, tone: "pending" };
  }

  if (key === "ERRO" || key === "ERROR" || key === "NEEDS_REVIEW") {
    return { label: key === "NEEDS_REVIEW" ? "Erro" : label, tone: "error" };
  }

  return { label, tone: "completed" };
};

export default function ChecklistListScreen({ navigation }) {
  const { user } = useContext(AuthContext);
  const { currentEntity, currentEntityId, isSuperAdmin } = useContext(EntityContext);
  const { online, queues } = useSync();
  const [checklists, setChecklists] = useState([]);
  const [vehiclesMap, setVehiclesMap] = useState({});
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [offlineSessions, setOfflineSessions] = useState([]);
  const [page, setPage] = useState(1);
  const [lastPage, setLastPage] = useState(1);

  const HOME_ROUTE = "Dashboard";

  const PER_PAGE = 15;

  const mapOfflineStatus = (session) => {
    if (!session) return "Offline";

    const queueEntry = (queues?.checklist || []).find(
      (entry) => entry?.meta?.localSessionId === session.id
    );

    if (queueEntry?.status === "error") return "Erro";
    if (queueEntry?.status === "sending") return "Enviando";
    if (queueEntry?.status === "pending") return "Offline";

    if (session.status === "synced") return "Sincronizado";
    if (session.status === "needs_review") return "Erro";
    if (session.status === "pending") return "Offline";
    return session.status || "Offline";
  };

  const refreshOfflineSessions = async () => {
    try {
      const sessions = await sessionStore.listSessions();
      const pending = sessions.filter((session) => !session.serverChecklistId);
      const mapped = pending.map((session) => ({
        id: session.id,
        offline: true,
        vehicle_id: session.vehicleId,
        vehicle: session.vehicle,
        vehicle_mileage: session.mileage,
        date: session.createdAt,
        status: mapOfflineStatus(session),
        localSession: session,
      }));
      setOfflineSessions(mapped);
    } catch (err) {
      console.warn(
        "Falha ao carregar checklists offline",
        err?.response?.data || err?.message || err
      );
      setOfflineSessions([]);
    }
  };

  const extractList = (response) => {
    if (!response) return [];
    if (Array.isArray(response.data)) return response.data;
    if (Array.isArray(response.data?.data)) return response.data.data;
    return [];
  };

  const extractLastPage = (response, fallback) => {
    if (!response) return fallback;
    if (response.data?.last_page != null) return response.data.last_page;
    if (response.data?.meta?.last_page != null) return response.data.meta.last_page;
    if (response.data?.total_pages != null) return response.data.total_pages;
    return fallback;
  };

  const extractCurrentPage = (response, fallback) => {
    if (!response) return fallback;
    if (response.data?.current_page != null) return response.data.current_page;
    if (response.data?.meta?.current_page != null) return response.data.meta.current_page;
    if (response.data?.page != null) return response.data.page;
    return fallback;
  };

  const requireEntity = requireEntitySelection(isSuperAdmin, currentEntityId);
  const entityLabel = useMemo(() => {
    if (!currentEntity) {
      return currentEntityId ? `Entidade #${currentEntityId}` : null;
    }
    const candidates = [
      currentEntity.name,
      currentEntity.fantasy_name,
      currentEntity.social_name,
      currentEntity.description,
    ];
    const name = candidates.find(
      (value) => typeof value === "string" && value.trim().length > 0
    );
    return name || (currentEntityId ? `Entidade #${currentEntityId}` : null);
  }, [currentEntity, currentEntityId]);

  const loadPage = async (pageToLoad = 1, { append = false } = {}) => {
    if (requireEntity) {
      setChecklists([]);
      setVehiclesMap({});
      setLoading(false);
      setRefreshing(false);
      setLoadingMore(false);
      return;
    }
    if (append) {
      if (loadingMore || pageToLoad <= page) return;
      setLoadingMore(true);
    } else if (!refreshing) {
      setLoading(true);
    }

    try {
      const params = {
        page: pageToLoad,
        per_page: PER_PAGE,
        ...(user?.id ? { user_id: user.id } : {}),
      };
      const clRes = await api.get("/checklists/paginated", {
        params: appendEntityParam(params, isSuperAdmin, currentEntityId),
      });
      const list = extractList(clRes);

      setChecklists((prev) => {
        if (!append) return list;
        const merged = [...prev];
        const existingIds = new Set(prev.map((item) => item.id));
        list.forEach((item) => {
          if (!existingIds.has(item.id)) {
            merged.push(item);
          }
        });
        return merged;
      });

      const current = extractCurrentPage(clRes, pageToLoad);
      setPage(current);
      setLastPage(extractLastPage(clRes, current));
    } catch (err) {
      console.error("Error loading checklists", err?.response?.data || err?.message || err);
    } finally {
      if (append) {
        setLoadingMore(false);
      } else {
        setLoading(false);
        setRefreshing(false);
      }
    }
  };

  useEffect(() => {
    const loadData = async () => {
      if (requireEntity) {
        setChecklists([]);
        setVehiclesMap({});
        setLoading(false);
        refreshOfflineSessions();
        return;
      }

      setLoading(true);
      try {
        const params = {
          page: 1,
          per_page: PER_PAGE,
          ...(user?.id ? { user_id: user.id } : {}),
        };
        const [clRes, vhRes] = await Promise.all([
          api.get("/checklists/paginated", {
            params: appendEntityParam(params, isSuperAdmin, currentEntityId),
          }),
          api.get("/vehicles", {
            params: appendEntityParam({}, isSuperAdmin, currentEntityId),
          }),
        ]);

        const list = extractList(clRes);
        setChecklists(list);
        refreshOfflineSessions();
        const current = extractCurrentPage(clRes, 1);
        setPage(current);
        setLastPage(extractLastPage(clRes, current));

        const vehicles = extractList(vhRes);
        const map = {};
        vehicles.forEach((v) => {
          if (v?.id != null) map[v.id] = v;
        });
        setVehiclesMap(map);
      } catch (err) {
        console.error("Error loading data", err?.response?.data || err?.message || err);
      } finally {
        setLoading(false);
      }
    };
    loadData();
  }, [
    user?.id,
    isSuperAdmin,
    currentEntityId,
    requireEntity,
  ]);

  useEffect(() => {
    refreshOfflineSessions();
  }, [queues, online]);

  const handleRefresh = () => {
    setRefreshing(true);
    refreshOfflineSessions();
    if (requireEntity) {
      setRefreshing(false);
      return;
    }

    const params = {
      page: 1,
      per_page: PER_PAGE,
      ...(user?.id ? { user_id: user.id } : {}),
    };
    Promise.all([
      api.get("/checklists/paginated", {
        params: appendEntityParam(params, isSuperAdmin, currentEntityId),
      }),
      api.get("/vehicles", {
        params: appendEntityParam({}, isSuperAdmin, currentEntityId),
      }),
    ])
      .then(([clRes, vhRes]) => {
        const list = extractList(clRes);
        setChecklists(list);
        const current = extractCurrentPage(clRes, 1);
        setPage(current);
        setLastPage(extractLastPage(clRes, current));

        const vehicles = extractList(vhRes);
        const map = {};
        vehicles.forEach((v) => {
          if (v?.id != null) map[v.id] = v;
        });
        setVehiclesMap(map);
      })
      .catch((err) => {
        console.error(
          "Error refreshing checklists",
          err?.response?.data || err?.message || err
        );
      })
      .finally(() => {
        setRefreshing(false);
      });
  };

  const handleLoadMore = () => {
    if (loadingMore || loading) return;
    if (page >= lastPage) return;
    const nextPage = page + 1;
    loadPage(nextPage, { append: true });
  };

  const renderItem = ({ item }) => {
    const vehicle = vehiclesMap[item.vehicle_id] || item.vehicle || {};
    const plate =
      vehicle?.plate || item.vehicleLabel || vehicle?.label || vehicle?.name || "—";
    const mileage = item.vehicle_mileage ?? item.mileage ?? "—";
    const dateStr = item.date
      ? new Date(item.date).toLocaleDateString()
      : item.created_at
      ? new Date(item.created_at).toLocaleDateString()
      : item.createdAt
      ? new Date(item.createdAt).toLocaleDateString()
      : "—";
    const statusPresentation = getChecklistStatusPresentation(item.status);
    const statusStyle =
      statusPresentation.tone === "warning"
        ? styles.warning
        : statusPresentation.tone === "danger"
        ? styles.danger
        : statusPresentation.tone === "pending"
        ? styles.pending
        : statusPresentation.tone === "error"
        ? styles.error
        : styles.completed;

    return (
      <TouchableOpacity
        style={styles.card}
        onPress={() =>
          navigation.navigate("ChecklistQuestions", {
            checklistId: item.id,
            entityId: item.entity_id ?? item.entityId ?? currentEntityId ?? null,
          })
        }
      >
        <View style={styles.row}>
          <Text style={styles.label}>ID:</Text>
          <Text style={styles.value}>{item.id ?? "—"}</Text>
        </View>
        <View style={styles.row}>
          <Text style={styles.label}>Veículo:</Text>
          <Text style={styles.value}>{plate}</Text>
        </View>
        <View style={styles.row}>
          <Text style={styles.label}>KM:</Text>
          <Text style={styles.value}>{mileage}</Text>
        </View>
        <View style={styles.row}>
          <Text style={styles.label}>Data:</Text>
          <Text style={styles.value}>{dateStr}</Text>
        </View>
        <View style={[styles.row, styles.statusRow]}>
          <Text style={[styles.label, styles.statusLabel]}>Status:</Text>
          <Text
            style={[
              styles.status,
              statusStyle,
            ]}
          >
            {statusPresentation.label}
          </Text>
        </View>
      </TouchableOpacity>
    );
  };

  const combinedList = useMemo(() => {
    return [...offlineSessions, ...checklists];
  }, [offlineSessions, checklists]);

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color="#FFF" />
      </View>
    );
  }

  return (
    // Se preferir usar área segura: <Screen bg="#2563EB">
    <View style={styles.container}>
      <View style={styles.topBar}>
              <TouchableOpacity
                style={[styles.topBtn, styles.menuBtn]}
                onPress={() => {
                  navigation.reset({ index: 0, routes: [{ name: HOME_ROUTE }] });
                }}
              >
                <Text style={styles.topBtnText}>Voltar</Text>
              </TouchableOpacity>

              <Text style={styles.headerTitle}>Meus Checklists</Text>

              {/* <TouchableOpacity
                style={[styles.topBtn, styles.newBtn]}
                onPress={() => navigation.navigate("SelectVehicle", { mode: "RDA_OPEN" })}
              >
                <Text style={styles.topBtnText}>Iniciar Checklist</Text>
              </TouchableOpacity> */}
            </View>
      {isSuperAdmin ? (
        <View style={styles.entityNotice}>
          <Text style={styles.entityNoticeText}>
            {requireEntity
              ? "Selecione uma entidade para visualizar os checklists."
              : `Entidade atual: ${entityLabel || `#${currentEntityId}`}`}
          </Text>
        </View>
      ) : null}
      {combinedList.length === 0 ? (
        <Text style={styles.emptyText}>
          {requireEntity
            ? "Selecione uma entidade para carregar os checklists."
            : "Nenhum checklist encontrado"}
        </Text>
      ) : (
        <FlatList
          data={combinedList}
          keyExtractor={(c) => String(c.id)}
          renderItem={renderItem}
          refreshing={refreshing}
          onRefresh={handleRefresh}
          onEndReached={handleLoadMore}
          onEndReachedThreshold={0.2}
          ListFooterComponent={
            loadingMore ? (
              <ActivityIndicator style={{ marginVertical: 16 }} color="#FFF" />
            ) : null
          }
          contentContainerStyle={styles.list}
        />
      )}
      <TouchableOpacity
        style={[styles.addButton, requireEntity && styles.addButtonDisabled]}
        onPress={() =>
          !requireEntity &&
          navigation.navigate("SelectVehicle", { mode: "CHECKLIST_ONLY" })
        }
        disabled={requireEntity}
      >
        <Text style={styles.addButtonText}>Adicionar Novo</Text>
      </TouchableOpacity>
    </View>
    // </Screen>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#0F172A",
    padding: 16,
    
  },
  center: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: "#0F172A",
  },
  emptyText: {
    color: "#FFF",
    textAlign: "center",
    marginTop: 20,
  },
  list: {
    alignItems: "center",
    paddingBottom: 80,
  },
  card: {
    maxWidth: 360,
    minWidth: 300,
    backgroundColor: "rgba(226, 232, 240, 0.08)",
    borderRadius: 12,
    padding: 16,
    marginBottom: 12,
    width: "100%",
    // alignItems: "space-between",
  },
  row: {
    flexDirection: "row",
    marginBottom: 4,
  },
  statusRow: {
    alignItems: "center",
    marginTop: 6,
    marginBottom: 0,
  },
  label: {
    color: "#94A3B8",
    fontWeight: "600",
    width: 80,
  },
  statusLabel: {
    color: "#94A3B8",
  },
  value: {
    color: "#FFF",
    fontWeight: "600",
  },
  status: {
    alignSelf: "flex-start",
    borderRadius: 999,
    borderWidth: 1,
    fontSize: 12,
    fontWeight: "800",
    includeFontPadding: false,
    minWidth: 74,
    overflow: "hidden",
    paddingHorizontal: 10,
    paddingVertical: 4,
    textAlign: "center",
  },
  pending: {
    backgroundColor: "rgba(255, 211, 77, 0.18)",
    borderColor: "rgba(255, 211, 77, 0.72)",
    color: "#FFD34D",
  },
  error: {
    backgroundColor: "rgba(255, 112, 112, 0.16)",
    borderColor: "rgba(255, 112, 112, 0.72)",
    color: "#FFB4B4",
  },
  completed: {
    backgroundColor: "rgba(28, 255, 103, 0.14)",
    borderColor: "rgba(28, 255, 103, 0.64)",
    color: "#22C55E",
  },
  warning: {
    backgroundColor: "rgba(255, 211, 77, 0.2)",
    borderColor: "#FFD34D",
    color: "#FFE37A",
  },
  danger: {
    backgroundColor: "rgba(255, 80, 80, 0.2)",
    borderColor: "#FF5050",
    color: "#FF8A8A",
  },
  addButton: {
    position: "absolute",
    bottom: 20,
    right: 30,
    backgroundColor: "#FFF",
    paddingVertical: 12,
    paddingHorizontal: 20,
    borderRadius: 24,
  },
  addButtonDisabled: { opacity: 0.6 },
  addButtonText: {
    color: "#2563EB",
    fontWeight: "bold",
  },

  topBar: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 12,
  },
  headerTitle: { flex: 1, textAlign: "center", fontSize: 18, fontWeight: "700", color: "#fff" },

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
  entityNotice: {
    backgroundColor: "rgba(226, 232, 240, 0.08)",
    borderRadius: 10,
    padding: 10,
    marginBottom: 12,
  },
  entityNoticeText: { color: "#94A3B8", textAlign: "center", fontSize: 13 },

});
