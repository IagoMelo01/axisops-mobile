// src/screens/RDAListScreen.js
import React, { useCallback, useContext, useEffect, useMemo, useState } from "react";
import {
  View,
  Text,
  FlatList,
  TouchableOpacity,
  ActivityIndicator,
  StyleSheet,
  Alert,
} from "react-native";
import { AuthContext } from "../contexts/AuthContext";
import { EntityContext } from "../contexts/EntityContext";
import RDAService from "../services/rda/RDAService";
import { appendEntityParam, matchesCurrentEntity, requireEntitySelection } from "../utils/entity";

// const VEHICLES_GET = "/vehicles"; // não necessário com resposta expandida
const HOME_ROUTE = "Dashboard"; // ajuste se o nome da rota do menu for outro

export default function RDAListScreen({ navigation }) {
  const { user, role } = useContext(AuthContext);
  const { currentEntity, currentEntityId, isSuperAdmin, isAdmin } = useContext(EntityContext);
  const [items, setItems] = useState([]);
  const [placasPorId, setPlacasPorId] = useState({});
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [lastPage, setLastPage] = useState(1);
  const [loadingMore, setLoadingMore] = useState(false);

  const normalizedRole = (role ? String(role).toUpperCase() : "");
  const shouldRestrictToMine = normalizedRole === "DRIVER" || normalizedRole === "MECHANIC";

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

  const buildDateRangeParams = () => {
    // Janela padrão: últimos 365 dias até agora
    const now = new Date();
    const from = new Date(now);
    from.setDate(from.getDate() - 365);
    return {
      start_date_from: from.toISOString(),
      start_date_to: now.toISOString(),
      // Observação: não usamos filtros de end_date para não excluir RDAs abertos
    };
  };

  const load = useCallback(async () => {
    try {
      if (requireEntity) {
        setItems([]);
        setPlacasPorId({});
        setLoading(false);
        setPage(1);
        setLastPage(1);
        return;
      }

      setLoading(true);

      const paramsBase = {
        per_page: 32,
        page: 1,
        ...buildDateRangeParams(),
      };

      const params = appendEntityParam(paramsBase, isSuperAdmin, currentEntityId);

      const routesRes = await RDAService.getAllRDAs(params, { paginated: true });

      // Estrutura paginada: { data: [...], current_page, last_page, ... }
      const pageData = routesRes || {};
      const rotasRaw = Array.isArray(pageData?.data) ? pageData.data : [];
      const rotas = isSuperAdmin
        ? rotasRaw.filter((route) => matchesCurrentEntity(route, currentEntityId))
        : rotasRaw;

      // Filtra apenas para perfis DRIVER/MECHANIC; admins veem todos da entidade
      const mine = shouldRestrictToMine && user?.id ? rotas.filter((r) => r.user_id === user.id) : rotas;
      mine.sort((a, b) => new Date(b.start_date) - new Date(a.start_date));

      // placas podem vir inline via route.vehicle.plate; manter mapa vazio como fallback
      const mapPlacas = {};
      mine.forEach((r) => {
        const vid = r?.vehicle?.id ?? r?.vehicle_id;
        if (vid != null) mapPlacas[vid] = r?.vehicle?.plate || mapPlacas[vid];
      });
      setPlacasPorId(mapPlacas);

      setItems(mine);
      setPage(pageData?.current_page || 1);
      setLastPage(pageData?.last_page || 1);
    } catch (e) {
      console.error(e?.response?.data || e?.message || e);
      Alert.alert("Erro", "Não foi possível carregar seus RDAs.");
    } finally {
      setLoading(false);
    }
  }, [
    user?.id,
    isSuperAdmin,
    currentEntityId,
    requireEntity,
  ]);

  const loadMore = useCallback(async () => {
    if (loadingMore || loading || requireEntity) return;
    if (page >= lastPage) return;
    try {
      setLoadingMore(true);
      const nextPage = page + 1;
      const paramsBase = {
        per_page: 32,
        page: nextPage,
        ...buildDateRangeParams(),
      };
      const params = appendEntityParam(paramsBase, isSuperAdmin, currentEntityId);
      const routesRes = await RDAService.getAllRDAs(params, { paginated: true });
      const pageData = routesRes || {};
      const rotasRaw = Array.isArray(pageData?.data) ? pageData.data : [];
      const rotas = isSuperAdmin
        ? rotasRaw.filter((route) => matchesCurrentEntity(route, currentEntityId))
        : rotasRaw;
      const mine = shouldRestrictToMine && user?.id ? rotas.filter((r) => r.user_id === user.id) : rotas;

      const mapPlacas = { ...placasPorId };
      mine.forEach((r) => {
        const vid = r?.vehicle?.id ?? r?.vehicle_id;
        if (vid != null) mapPlacas[vid] = r?.vehicle?.plate || mapPlacas[vid];
      });
      setPlacasPorId(mapPlacas);

      const merged = [...items, ...mine];
      // garantir ordenação por data de início desc
      merged.sort((a, b) => new Date(b.start_date) - new Date(a.start_date));
      setItems(merged);
      setPage(pageData?.current_page || nextPage);
      setLastPage(pageData?.last_page || lastPage);
    } catch (e) {
      console.error(e?.response?.data || e?.message || e);
    } finally {
      setLoadingMore(false);
    }
  }, [
    loadingMore,
    loading,
    requireEntity,
    page,
    lastPage,
    isSuperAdmin,
    currentEntityId,
    user?.id,
    shouldRestrictToMine,
    placasPorId,
    items,
  ]);

  useEffect(() => {
    const unsub = navigation.addListener("focus", () => {
      if (requireEntity) {
        setItems([]);
        setPlacasPorId({});
        setLoading(false);
        return;
      }
      load();
    });
    return unsub;
  }, [navigation, load, requireEntity]);

  const renderItem = ({ item }) => {
    const isOpen = !item.end_date;
    const placa =
      item?.vehicle?.plate ||
      placasPorId[item.vehicle_id] ||
      String(item.vehicle_id);

    return (
      <TouchableOpacity
        style={styles.card}
        onPress={() =>
          navigation.navigate("RDADetails", {
            rdaId: item.id,
          })
        }
      >
        <Text style={styles.title}>
          #{item.id} • {item.origin || "-"} → {item.destination || "-"}
        </Text>
        <Text style={styles.sub}>
          Veículo: {placa} • Início: {item.start_date || "-"}
        </Text>
        <Text style={[styles.badge, isOpen ? styles.open : styles.closed]}>
          {isOpen ? "Aberto" : "Fechado"}
        </Text>
      </TouchableOpacity>
    );
  };

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color="#FFF" />
        <Text style={{ marginTop: 8, color: "#FFF" }}>Carregando RDAs...</Text>
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: "#0F172A", padding: 16 }}>
      {/* Top bar com Voltar ao Menu e Iniciar RDA */}
      <View style={styles.topBar}>
        <TouchableOpacity
          style={[styles.topBtn, styles.menuBtn]}
          onPress={() => {
            navigation.reset({ index: 0, routes: [{ name: HOME_ROUTE }] });
          }}
        >
          <Text style={styles.topBtnText}>Voltar</Text>
        </TouchableOpacity>

        <Text style={styles.headerTitle}>Meus RDAs</Text>

        <TouchableOpacity
          style={[
            styles.topBtn,
            styles.newBtn,
            requireEntity && styles.topBtnDisabled,
          ]}
          onPress={() => {
            if (requireEntity) return;
            navigation.navigate("SelectVehicle", { mode: "RDA_OPEN" });
          }}
          disabled={requireEntity}
        >
          <Text style={styles.topBtnText}>Iniciar RDA</Text>
        </TouchableOpacity>
      </View>

      {isSuperAdmin ? (
        <View style={styles.entityNotice}>
          <Text style={styles.entityNoticeText}>
            {requireEntity
              ? "Selecione uma entidade para visualizar e iniciar RDAs."
              : `Entidade atual: ${entityLabel || `#${currentEntityId}`}`}
          </Text>
        </View>
      ) : null}

      {items.length === 0 ? (
        <View style={[styles.center, { paddingTop: 40 }]}>
          <Text style={styles.emptyMessage}>
            {requireEntity
              ? "Selecione uma entidade para listar seus RDAs."
              : "Nenhum RDA encontrado."}
          </Text>
        </View>
      ) : (
        <FlatList
          data={items}
          keyExtractor={(it) => String(it.id)}
          renderItem={renderItem}
          contentContainerStyle={{ paddingVertical: 8 }}
          ItemSeparatorComponent={() => <View style={{ height: 10 }} />}
          onEndReachedThreshold={0.4}
          onEndReached={loadMore}
          ListFooterComponent={
            loadingMore ? (
              <View style={{ paddingVertical: 12 }}>
                <ActivityIndicator color="#fff" />
              </View>
            ) : null
          }
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
    container: {
    flex: 1,
    backgroundColor: '#0F172A',
    alignItems: 'center',
    justifyContent: 'center',
    },
  center: { flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: "#0F172A" },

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

  card: {
    backgroundColor: "rgba(226, 232, 240, 0.08)",
    borderRadius: 12,
    padding: 14,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "#2563EB",
  },
  title: { fontSize: 16, fontWeight: "700", color: "#fff" },
  sub: { color: "#b3b3b3ff", marginTop: 6 },
  badge: {
    alignSelf: "flex-start",
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 20,
    marginTop: 8,
    fontWeight: "700",
  },
  open: { backgroundColor: "#918f27ff", color: "#d0ff00ff" },
  closed: { backgroundColor: "rgba(34, 197, 94, 0.16)", color: "#22C55E" },
  entityNotice: {
    backgroundColor: "rgba(226, 232, 240, 0.08)",
    borderRadius: 10,
    padding: 10,
    marginBottom: 12,
  },
  entityNoticeText: { color: "#94A3B8", fontSize: 13, textAlign: "center" },
  topBtnDisabled: { opacity: 0.6 },
  emptyMessage: { color: "#fff", textAlign: "center" },
});
