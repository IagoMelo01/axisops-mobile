import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { MaterialCommunityIcons } from "@expo/vector-icons";

const getEntityId = (entity) => {
  if (!entity || typeof entity !== "object") {
    return entity;
  }

  if (entity.id != null) {
    return entity.id;
  }

  if (entity.entity_id != null) {
    return entity.entity_id;
  }

  if (entity.entityId != null) {
    return entity.entityId;
  }

  return entity;
};

const getEntityLabel = (entity) => {
  if (!entity || typeof entity !== "object") {
    const id = getEntityId(entity);
    return id != null ? `Entidade #${id}` : "Entidade";
  }

  if (entity?.name) {
    return entity.name;
  }

  const id = getEntityId(entity);
  return id != null ? `Entidade #${id}` : "Entidade";
};

const getEntityHelperText = (entity) => {
  if (!entity || typeof entity !== "object") {
    return null;
  }

  if (entity?.slug) {
    return `slug: ${entity.slug}`;
  }

  if (entity?.cnpj) {
    return entity.cnpj;
  }

  return null;
};

export default function EntitySelector({
  entities = [],
  selectedEntity = null,
  onSelectEntity,
  label,
  placeholder = "Buscar entidade...",
  placeholderTextColor = "#94A3B8",
  loading = false,
  disabled = false,
  style,
  inputStyle,
  labelStyle,
  inputContainerStyle,
  dropdownStyle,
  iconColor = "#2563EB",
}) {
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [inputValue, setInputValue] = useState("");
  const [isFocused, setIsFocused] = useState(false);
  const inputRef = useRef(null);

  useEffect(() => {
    if (!isDropdownOpen) {
      setQuery("");
    }
  }, [isDropdownOpen]);

  useEffect(() => {
    if (!isFocused && !isDropdownOpen) {
      setInputValue(selectedEntity ? getEntityLabel(selectedEntity) : "");
    }
  }, [selectedEntity, isFocused, isDropdownOpen]);

  const handleSelect = (entity) => {
    if (typeof onSelectEntity === "function") {
      onSelectEntity(entity);
    }
    setInputValue(getEntityLabel(entity));
    setIsDropdownOpen(false);
    setQuery("");
    inputRef.current?.blur?.();
  };

  const filteredEntities = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();

    if (!normalizedQuery) {
      return entities;
    }

    return entities.filter((entity) => {
      const entityId = getEntityId(entity);
      const labelValue = getEntityLabel(entity).toLowerCase();
      const helperValue = (getEntityHelperText(entity) || "").toLowerCase();
      const idValue = entityId != null ? String(entityId).toLowerCase() : "";

      return (
        labelValue.includes(normalizedQuery) ||
        helperValue.includes(normalizedQuery) ||
        idValue.includes(normalizedQuery)
      );
    });
  }, [entities, query]);

  const renderItem = ({ item }) => {
    const entityId = getEntityId(item);
    const selectedId = getEntityId(selectedEntity);
    const isActive = selectedId != null && selectedId === entityId;
    const helper = getEntityHelperText(item);

    return (
      <TouchableOpacity
        style={[styles.optionItem, isActive && styles.optionItemActive]}
        onPress={() => handleSelect(item)}
        onMouseDown={
          Platform.OS === "web"
            ? (event) => {
                event.preventDefault();
              }
            : undefined
        }
        activeOpacity={0.85}
      >
        <View style={styles.optionTextContainer}>
          <Text style={[styles.optionLabel, isActive && styles.optionLabelActive]}>
            {getEntityLabel(item)}
          </Text>
          {helper ? (
            <Text style={[styles.optionHelper, isActive && styles.optionHelperActive]}>
              {helper}
            </Text>
          ) : null}
        </View>
        {isActive ? (
          <MaterialCommunityIcons name="check" size={18} color="#2563EB" />
        ) : null}
      </TouchableOpacity>
    );
  };

  return (
    <View style={[styles.container, style]}>
      {label ? <Text style={[styles.label, labelStyle]}>{label}</Text> : null}
      <View
        style={[
          styles.inputContainer,
          disabled && styles.inputContainerDisabled,
          inputContainerStyle,
        ]}
      >
        <MaterialCommunityIcons name="office-building" size={20} color={iconColor} />
        <TextInput
          ref={inputRef}
          style={[styles.input, inputStyle]}
          value={inputValue}
          onChangeText={(text) => {
            setInputValue(text);
            setQuery(text);
            if (!isDropdownOpen) {
              setIsDropdownOpen(true);
            }
          }}
          onFocus={() => {
            if (!disabled) {
              setIsFocused(true);
              setIsDropdownOpen(true);
            }
          }}
          onBlur={() => {
            setIsFocused(false);
            setIsDropdownOpen(false);
            setQuery("");
            setInputValue(selectedEntity ? getEntityLabel(selectedEntity) : "");
          }}
          placeholder={placeholder}
          placeholderTextColor={placeholderTextColor}
          editable={!disabled}
        />
        <TouchableOpacity
          style={styles.chevronButton}
          onPress={() => {
            if (disabled) return;
            if (isDropdownOpen) {
              inputRef.current?.blur?.();
            }
            setIsDropdownOpen((prev) => !prev);
          }}
          activeOpacity={0.8}
        >
          <MaterialCommunityIcons
            name={isDropdownOpen ? "chevron-up" : "chevron-down"}
            size={20}
            color={iconColor}
          />
        </TouchableOpacity>
      </View>
      {isDropdownOpen ? (
        <View
          style={[styles.dropdown, dropdownStyle]}
          onMouseDown={
            Platform.OS === "web"
              ? (event) => {
                  event.preventDefault();
                }
              : undefined
          }
        >
          {loading ? (
        <View style={styles.loadingState}>
          <ActivityIndicator color="#2563EB" />
          <Text style={styles.loadingText}>Carregando entidades...</Text>
        </View>
          ) : filteredEntities.length > 0 ? (
            <FlatList
              data={filteredEntities}
              keyExtractor={(item, index) => {
                const itemId = getEntityId(item);
                if (itemId != null) {
                  return String(itemId);
                }
                return `${index}`;
              }}
              renderItem={renderItem}
              keyboardShouldPersistTaps="always"
              style={styles.list}
              contentContainerStyle={styles.listContent}
            />
          ) : (
            <View style={styles.emptyState}>
              <MaterialCommunityIcons
                name="database-search"
                size={20}
                color="#94A3B8"
                style={styles.emptyIcon}
              />
              <Text style={styles.emptyText}>Nenhuma entidade encontrada.</Text>
            </View>
          )}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    width: "100%",
  },
  label: {
    marginBottom: 6,
    color: "#0F172A",
    fontSize: 14,
    fontWeight: "600",
  },
  inputContainer: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#E2E8F0",
    borderWidth: 1,
    borderColor: "#94A3B8",
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  inputContainerDisabled: {
    opacity: 0.6,
  },
  input: {
    flex: 1,
    marginLeft: 10,
    fontSize: 15,
    color: "#0F172A",
  },
  chevronButton: {
    marginLeft: 8,
  },
  dropdown: {
    marginTop: 8,
    backgroundColor: "#FFF",
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "#E2E8F0",
    shadowColor: "#0F172A",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.1,
    shadowRadius: 8,
    elevation: 4,
    maxHeight: 240,
  },
  loadingState: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 16,
    paddingHorizontal: 20,
  },
  loadingText: {
    color: "#2563EB",
    fontSize: 14,
    marginLeft: 12,
  },
  list: {
    maxHeight: 240,
  },
  listContent: {
    paddingVertical: 4,
  },
  optionItem: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  optionItemActive: {
    backgroundColor: "#E2E8F0",
  },
  optionTextContainer: {
    flex: 1,
    marginRight: 12,
  },
  optionLabel: {
    color: "#0F172A",
    fontSize: 15,
    fontWeight: "600",
  },
  optionLabelActive: {
    color: "#2563EB",
  },
  optionHelper: {
    marginTop: 4,
    color: "#94A3B8",
    fontSize: 12,
  },
  optionHelperActive: {
    color: "#2563EB",
  },
  emptyState: {
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 20,
    paddingHorizontal: 16,
  },
  emptyIcon: {
    marginBottom: 6,
  },
  emptyText: {
    color: "#94A3B8",
    fontSize: 13,
  },
});
