import React, { useMemo, useState } from "react";
import {
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";

const normalize = (value) => String(value ?? "").toLowerCase();

export default function VehicleAutocompleteInput({
  data = [],
  query = "",
  onQueryChange,
  onSelect,
  placeholder = "Selecione o veículo",
  containerStyle,
  inputStyle,
  dropdownStyle,
  emptyText = "Nenhum veículo encontrado",
  disabled = false,
}) {
  const [focused, setFocused] = useState(false);

  const filteredData = useMemo(() => {
    const text = normalize(query).trim();
    if (!text) {
      return data;
    }
    return data.filter((item) => {
      const label = normalize(item?.label);
      const plate = normalize(item?.plate);
      return label.includes(text) || plate.includes(text);
    });
  }, [data, query]);

  const handleSelect = (item) => {
    if (!item) return;
    onSelect?.(item);
    setFocused(false);
  };

  const handleBlur = () => {
    setTimeout(() => {
      setFocused(false);
    }, 150);
  };

  const containerStyles = useMemo(() => {
    const stylesArray = [styles.container, containerStyle];
    if (focused && !disabled) {
      stylesArray.push(styles.containerFocused);
    }
    return stylesArray;
  }, [containerStyle, disabled, focused]);

  return (
    <View style={containerStyles}>
      <TextInput
        style={[styles.input, inputStyle, disabled && styles.disabledInput]}
        value={query}
        onChangeText={(text) => onQueryChange?.(text)}
        placeholder={placeholder}
        placeholderTextColor="#94A3B8"
        onFocus={() => {
          if (!disabled) {
            setFocused(true);
          }
        }}
        onBlur={handleBlur}
        editable={!disabled}
      />
      {focused && !disabled ? (
        <View style={[styles.dropdown, dropdownStyle]}>
          {filteredData.length === 0 ? (
            <View style={styles.emptyContainer}>
              <Text style={styles.emptyText}>{emptyText}</Text>
            </View>
          ) : (
            <ScrollView keyboardShouldPersistTaps="handled">
              {filteredData.map((item) => (
                <TouchableOpacity
                  key={String(item.id)}
                  style={styles.option}
                  onPress={() => handleSelect(item)}
                >
                  <Text style={styles.optionLabel}>{item.label}</Text>
                  {item.alias && item.alias !== item.label ? (
                    <Text style={styles.optionSubtitle}>{item.alias}</Text>
                  ) : null}
                </TouchableOpacity>
              ))}
            </ScrollView>
          )}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    position: "relative",
    zIndex: Platform.select({ web: 20, default: 1 }),
  },
  containerFocused: {
    zIndex: 50,
    elevation: 50,
  },
  input: {
    backgroundColor: "#E2E8F0",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#E2E8F0",
    paddingHorizontal: 14,
    paddingVertical: 10,
    color: "#0F172A",
  },
  disabledInput: {
    opacity: 0.6,
  },
  dropdown: {
    position: "absolute",
    top: "100%",
    left: 0,
    right: 0,
    backgroundColor: "#FFF",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#E2E8F0",
    marginTop: 6,
    maxHeight: 220,
    shadowColor: "#000",
    shadowOpacity: 0.08,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
    elevation: 5,
  },
  option: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: "#E2E8F0",
  },
  optionLabel: {
    fontSize: 14,
    fontWeight: "600",
    color: "#0F172A",
  },
  optionSubtitle: {
    fontSize: 12,
    color: "#94A3B8",
    marginTop: 2,
  },
  emptyContainer: {
    paddingVertical: 16,
    paddingHorizontal: 14,
  },
  emptyText: {
    color: "#94A3B8",
    fontSize: 13,
  },
});
