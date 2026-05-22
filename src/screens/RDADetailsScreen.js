// src/screens/RDADetailsScreen.js
import React, { useContext, useEffect, useMemo, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  ActivityIndicator,
  TouchableOpacity,
  ScrollView,
  Alert,
} from "react-native";
import api from "../api/api";
import RDAService from "../services/rda/RDAService";
import { EntityContext } from "../contexts/EntityContext";
import {
  extractContractClosingFields,
  extractContractOpeningFields,
} from "../utils/contractFields";
import {
  appendEntityParam,
  matchesCurrentEntity,
  requireEntitySelection,
} from "../utils/entity";

const VEHICLE_GET = (id) => `/vehicles/${id}`;
const USER_GET = (id) => `/users/${id}`;

const unwrapResponseData = (response) => {
  if (!response) return response;
  if (response.data?.data !== undefined) return response.data.data;
  return response.data ?? response;
};

function InfoRow({ label, value }) {
  return (
    <View style={styles.row}>
      <Text style={styles.label}>{label}</Text>
      <Text style={styles.value}>{value ?? "—"}</Text>
    </View>
  );
}

function fmtDate(d) {
  if (!d) return "—";
  try {
    const dt = new Date(d);
    if (Number.isNaN(dt.getTime())) return String(d);
    return dt.toLocaleString();
  } catch {
    return String(d);
  }
}

export default function RDADetailsScreen({ route, navigation }) {
  const { rdaId } = route.params || {};
  const [rda, setRda] = useState(null);
  const [vehiclePlate, setVehiclePlate] = useState(null);
  const [userName, setUserName] = useState(null);
  const [loading, setLoading] = useState(true);
  const [closingFieldGroups, setClosingFieldGroups] = useState([]);
  const [openingFieldGroups, setOpeningFieldGroups] = useState([]);

  const { currentEntityId, isSuperAdmin } = useContext(EntityContext);
  const requireEntity = requireEntitySelection(isSuperAdmin, currentEntityId);

  const resolveUserName = async (data) => {
    // 1) inline no payload da rota
    const inline =
      data?.user?.name || data?.user_name || data?.user?.full_name;
    if (inline) {
      setUserName(inline);
      return;
    }
    // 2) fallback por GET /users/{id}
    if (data?.user_id) {
      try {
        const u = await api.get(USER_GET(data.user_id), {
          params: appendEntityParam({}, isSuperAdmin, currentEntityId),
        });
        const userData = unwrapResponseData(u);
        const name =
          userData?.name || userData?.full_name || String(data.user_id);
        setUserName(name);
      } catch {
        setUserName(String(data.user_id));
      }
    } else {
      setUserName("—");
    }
  };

  const closingFields = useMemo(
    () =>
      closingFieldGroups.flatMap((group) =>
        Array.isArray(group.fields) ? group.fields : []
      ),
    [closingFieldGroups]
  );

  const closingFieldMap = useMemo(() => {
    const map = new Map();
    closingFields.forEach((field) => {
      if (field?.key) {
        map.set(field.key, field);
      }
    });
    return map;
  }, [closingFields]);

  const openingFields = useMemo(
    () =>
      openingFieldGroups.flatMap((group) =>
        Array.isArray(group.fields) ? group.fields : []
      ),
    [openingFieldGroups]
  );

  const openingFieldMap = useMemo(() => {
    const map = new Map();
    openingFields.forEach((field) => {
      if (field?.key) {
        map.set(field.key, field);
      }
    });
    return map;
  }, [openingFields]);

  const formatAdditionalValue = (field, value) => {
    if (value === undefined || value === null || value === "") {
      return "—";
    }
    if (field?.type === "boolean") {
      return value ? "Sim" : "Não";
    }
    if (Array.isArray(value)) {
      return value.join(", ");
    }
    return String(value);
  };

  const load = async () => {
    try {
      setLoading(true);
      if (requireEntity) {
        setRda(null);
        setVehiclePlate(null);
        setUserName(null);
        setClosingFieldGroups([]);
        setOpeningFieldGroups([]);
        return;
      }

      const r = await RDAService.getRDAById(
        rdaId,
        appendEntityParam({}, isSuperAdmin, currentEntityId)
      );
      const data = r?.data ?? r ?? null;
      if (
        isSuperAdmin &&
        !matchesCurrentEntity(data, currentEntityId, { allowMissing: true })
      ) {
        setRda(null);
        Alert.alert(
          "Rota não disponível",
          "O RDA selecionado não pertence à entidade atual."
        );
        navigation.goBack();
        return;
      }
      setRda(data);
      setClosingFieldGroups([]);

      // placa
      const inlinePlate = data?.vehicle?.plate;
      if (inlinePlate) {
        setVehiclePlate(inlinePlate);
      } else if (data?.vehicle_id) {
        try {
          const v = await api.get(VEHICLE_GET(data.vehicle_id), {
            params: appendEntityParam({}, isSuperAdmin, currentEntityId),
          });
          const vehicle = unwrapResponseData(v);
          setVehiclePlate(vehicle?.plate || String(data.vehicle_id));
        } catch {
          setVehiclePlate(String(data.vehicle_id));
        }
      }

      // nome do usuário
      await resolveUserName(data);

      let contractData = data?.contract;
      if (!contractData && data?.contract_id) {
        try {
          const contractResponse = await api.get(`/contracts/${data.contract_id}`, {
            params: appendEntityParam({}, isSuperAdmin, currentEntityId),
          });
          contractData = unwrapResponseData(contractResponse);
        } catch (error) {
          console.warn(
            "Falha ao carregar contrato para detalhes do RDA",
            error?.response?.data || error?.message
          );
        }
      }

      const closingExtraction = extractContractClosingFields(
        contractData || {},
        data || {}
      );
      setClosingFieldGroups(closingExtraction.groups || []);

      const openingExtraction = extractContractOpeningFields(
        contractData || {},
        data || {}
      );
      setOpeningFieldGroups(openingExtraction.groups || []);
    } catch (e) {
      console.error(e?.response?.data || e?.message || e);
      Alert.alert("Erro", "Não foi possível carregar os detalhes do RDA.");
      navigation.goBack();
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [rdaId, currentEntityId, isSuperAdmin, requireEntity]);

  const openingResponses = rda?.opening_additional_data || {};
  const closingResponses = rda?.closing_additional_data || {};

  const unmatchedOpeningEntries = Object.entries(openingResponses).filter(
    ([key]) => !openingFieldMap.has(key)
  );

  const unmatchedClosingEntries = Object.entries(closingResponses).filter(
    ([key]) => !closingFieldMap.has(key)
  );
  const hasOpeningAnswers = openingFields.length || unmatchedOpeningEntries.length;
  const hasClosingAnswers = closingFields.length || unmatchedClosingEntries.length;

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color="#FFF" />
        <Text style={{ color: "#FFF", marginTop: 8 }}>Carregando...</Text>
      </View>
    );
  }

  if (requireEntity) {
    return (
      <View style={styles.center}>
        <Text style={styles.requireEntityText}>
          Selecione uma entidade para visualizar os detalhes do RDA.
        </Text>
        <TouchableOpacity
          style={[styles.btn, styles.btnLight]}
          onPress={() => navigation.goBack()}
        >
          <Text style={[styles.btnText, { color: "#2563EB" }]}>Voltar</Text>
        </TouchableOpacity>
      </View>
    );
  }

  if (!rda) {
    return (
      <View style={styles.center}>
        <Text style={{ color: "#FFF" }}>RDA não encontrado.</Text>
        <TouchableOpacity style={[styles.btn, styles.btnLight]} onPress={() => navigation.goBack()}>
          <Text style={[styles.btnText, { color: "#2563EB" }]}>Voltar</Text>
        </TouchableOpacity>
      </View>
    );
  }

  const isOpen = !rda.end_date;

  return (
    <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
      <View style={styles.header}>
        <Text style={styles.title}>Detalhes do RDA</Text>
        <Text style={styles.subtitle}>#{rda.id}</Text>
      </View>

      <View style={styles.card}>
        <InfoRow label="Status" value={isOpen ? "Aberto" : "Fechado"} />
        <InfoRow label="Veículo" value={vehiclePlate || rda.vehicle_id} />
        <InfoRow label="Usuário" value={userName} />
        <InfoRow label="Origem" value={rda.origin} />
        <InfoRow label="Destino" value={rda.destination} />

        <InfoRow label="Início" value={fmtDate(rda.start_date)} />
        <InfoRow label="Fim" value={fmtDate(rda.end_date)} />

        <InfoRow label="KM inicial" value={rda.mileage_start} />
        <InfoRow label="KM final" value={rda.mileage_end} />

        <InfoRow label="Criado em" value={fmtDate(rda.created_at)} />
        <InfoRow label="Atualizado em" value={fmtDate(rda.updated_at)} />
      </View>

      <View style={{ height: 12 }} />

      {hasOpeningAnswers || hasClosingAnswers ? (
        <>
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>Respostas adicionais</Text>
            <Text style={styles.sectionSubtitle}>
              Informações preenchidas nos campos extras definidos pelo contrato.
            </Text>

            {hasOpeningAnswers ? (
              <View style={styles.extraSection}>
                <Text style={styles.extraSectionTitle}>Abertura</Text>
                {openingFieldGroups.map((group) => (
                  <View key={group.key || group.title} style={styles.extraGroup}>
                    {group.title ? (
                      <Text style={styles.extraGroupTitle}>{group.title}</Text>
                    ) : null}
                    {Array.isArray(group.fields) && group.fields.length ? (
                      group.fields.map((field) => (
                        <View style={styles.extraRow} key={field.key}>
                          <Text style={styles.extraLabel}>{field.label}</Text>
                          <Text style={styles.extraValue}>
                            {formatAdditionalValue(field, openingResponses[field.key])}
                          </Text>
                        </View>
                      ))
                    ) : (
                      <Text style={styles.extraEmpty}>Nenhum campo disponível.</Text>
                    )}
                  </View>
                ))}
                {unmatchedOpeningEntries.length ? (
                  <View style={styles.extraGroup}>
                    <Text style={styles.extraGroupTitle}>Outros campos</Text>
                    {unmatchedOpeningEntries.map(([key, value]) => (
                      <View style={styles.extraRow} key={key}>
                        <Text style={styles.extraLabel}>{key}</Text>
                        <Text style={styles.extraValue}>{formatAdditionalValue(null, value)}</Text>
                      </View>
                    ))}
                  </View>
                ) : null}
              </View>
            ) : null}

            {hasClosingAnswers ? (
              <View style={[styles.extraSection, { marginTop: hasOpeningAnswers ? 16 : 0 }]}>
                <Text style={styles.extraSectionTitle}>Fechamento</Text>
                {closingFieldGroups.map((group) => (
                  <View key={group.key || group.title} style={styles.extraGroup}>
                    {group.title ? (
                      <Text style={styles.extraGroupTitle}>{group.title}</Text>
                    ) : null}
                    {Array.isArray(group.fields) && group.fields.length ? (
                      group.fields.map((field) => (
                        <View style={styles.extraRow} key={field.key}>
                          <Text style={styles.extraLabel}>{field.label}</Text>
                          <Text style={styles.extraValue}>
                            {formatAdditionalValue(field, closingResponses[field.key])}
                          </Text>
                        </View>
                      ))
                    ) : (
                      <Text style={styles.extraEmpty}>Nenhum campo disponível.</Text>
                    )}
                  </View>
                ))}
                {unmatchedClosingEntries.length ? (
                  <View style={styles.extraGroup}>
                    <Text style={styles.extraGroupTitle}>Outros campos</Text>
                    {unmatchedClosingEntries.map(([key, value]) => (
                      <View style={styles.extraRow} key={key}>
                        <Text style={styles.extraLabel}>{key}</Text>
                        <Text style={styles.extraValue}>{formatAdditionalValue(null, value)}</Text>
                      </View>
                    ))}
                  </View>
                ) : null}
              </View>
            ) : null}
          </View>
          <View style={{ height: 12 }} />
        </>
      ) : (
        <View style={{ height: 12 }} />
      )}

      <View style={styles.actions}>
        <TouchableOpacity
          style={[styles.btn, styles.btnLight]}
          onPress={() => navigation.goBack()}
        >
          <Text style={[styles.btnText, { color: "#2563EB" }]}>Voltar</Text>
        </TouchableOpacity>

        {/* Atalho: só aparece se o RDA estiver aberto */}
        {isOpen && (
          <TouchableOpacity
            style={[styles.btn, styles.btnPrimary]}
            onPress={() => navigation.navigate("RDAOpen", { rdaId: rda.id })}
          >
            <Text style={styles.btnText}>Abrir RDA</Text>
          </TouchableOpacity>
        )}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, backgroundColor: "#0F172A", minHeight: "100%" },
  center: { flex: 1, backgroundColor: "#0F172A", alignItems: "center", justifyContent: "center" },
  requireEntityText: {
    color: "#FFF",
    fontSize: 16,
    textAlign: "center",
    marginBottom: 16,
    paddingHorizontal: 24,
  },

  header: { marginBottom: 12 },
  title: { color: "#FFF", fontSize: 18, fontWeight: "800" },
  subtitle: { color: "#E2E8F0", marginTop: 4 },

  card: {
    backgroundColor: "rgba(226, 232, 240, 0.08)",
    borderRadius: 12,
    padding: 16,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "rgba(226, 232, 240, 0.16)",
  },
  sectionTitle: {
    color: "#FFF",
    fontSize: 16,
    fontWeight: "700",
    marginBottom: 6,
  },
  sectionSubtitle: {
    color: "#94A3B8",
    fontSize: 12,
    marginBottom: 12,
  },
  row: { flexDirection: "row", justifyContent: "space-between", marginBottom: 8 },
  label: { color: "#94A3B8", fontWeight: "600" },
  value: { color: "#FFF", fontWeight: "700" },

  extraGroup: {
    marginTop: 10,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: "rgba(226, 232, 240, 0.16)",
    gap: 6,
  },
  extraSection: {
    marginTop: 12,
  },
  extraSectionTitle: {
    color: "#FFF",
    fontSize: 14,
    fontWeight: "700",
    marginBottom: 8,
  },
  extraGroupTitle: {
    color: "#E2E8F0",
    fontWeight: "700",
    fontSize: 13,
  },
  extraRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    gap: 12,
  },
  extraLabel: {
    color: "#94A3B8",
    fontSize: 12,
    flex: 1,
  },
  extraValue: {
    color: "#FFF",
    fontWeight: "700",
    fontSize: 13,
    flex: 1,
    textAlign: "right",
  },
  extraEmpty: {
    color: "#94A3B8",
    fontStyle: "italic",
    fontSize: 12,
  },

  actions: { flexDirection: "row", gap: 10, marginTop: 12 },
  btn: { flex: 1, paddingVertical: 12, borderRadius: 10, alignItems: "center" },
  btnPrimary: { backgroundColor: "#FFF" },
  btnLight: { backgroundColor: "#E2E8F0" },
  btnText: { color: "#2563EB", fontWeight: "800" },
});
