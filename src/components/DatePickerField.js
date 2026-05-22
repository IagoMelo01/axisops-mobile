import React, { useEffect, useMemo, useState } from "react";
import {
  Modal,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import DateTimePicker, {
  DateTimePickerAndroid,
} from "@react-native-community/datetimepicker";

const pad = (value) => String(value).padStart(2, "0");

const toDateValue = (value) => {
  if (!value) return null;
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value;
  }
  if (typeof value === "string") {
    const [datePart] = value.split("T");
    const [year, month, day] = datePart.split("-").map(Number);
    if (
      Number.isFinite(year) &&
      Number.isFinite(month) &&
      Number.isFinite(day)
    ) {
      const parsed = new Date(year, month - 1, day);
      if (!Number.isNaN(parsed.getTime())) {
        return parsed;
      }
    }
  }
  return null;
};

const formatForApi = (date) => {
  if (!(date instanceof Date)) return "";
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};

const toDateOrNull = (value) => {
  const parsed = toDateValue(value);
  return parsed instanceof Date && !Number.isNaN(parsed.getTime())
    ? parsed
    : null;
};

const formatForDisplay = (value) => {
  const date = toDateValue(value);
  if (!date) return "";
  const day = pad(date.getDate());
  const month = pad(date.getMonth() + 1);
  const year = date.getFullYear();
  return `${day}/${month}/${year}`;
};

const sanitizeDigits = (value) => (value || "").replace(/\D+/g, "");

const applyBrazilianMask = (value) => {
  const digits = sanitizeDigits(value).slice(0, 8);
  const parts = [];
  if (digits.length > 0) {
    parts.push(digits.slice(0, Math.min(2, digits.length)));
  }
  if (digits.length >= 3) {
    parts.push(digits.slice(2, Math.min(4, digits.length)));
  }
  if (digits.length >= 5) {
    parts.push(digits.slice(4, 8));
  }
  return parts.join("/");
};

const parseBrazilianDate = (value) => {
  if (!value || value.length !== 10) return null;
  const [day, month, year] = value.split("/").map(Number);
  if (
    !Number.isFinite(day) ||
    !Number.isFinite(month) ||
    !Number.isFinite(year) ||
    year < 1000
  ) {
    return null;
  }
  const parsed = new Date(year, month - 1, day);
  if (
    Number.isNaN(parsed.getTime()) ||
    parsed.getDate() !== day ||
    parsed.getMonth() !== month - 1 ||
    parsed.getFullYear() !== year
  ) {
    return null;
  }
  return parsed;
};

export default function DatePickerField({
  value,
  onChange,
  placeholder = "Selecione a data",
  containerStyle,
  inputStyle,
  minimumDate,
  maximumDate,
  disabled = false,
}) {
  const initialDate = useMemo(() => toDateValue(value) || new Date(), [value]);
  const [iosVisible, setIosVisible] = useState(false);
  const [iosTempDate, setIosTempDate] = useState(initialDate);
  const [textValue, setTextValue] = useState(() => formatForDisplay(value));


  useEffect(() => {
    setIosTempDate(initialDate);
  }, [initialDate]);

  useEffect(() => {
    setTextValue(formatForDisplay(value));
  }, [value]);

  const handleConfirm = (nextDate) => {
    if (!nextDate) return;
    const minDateObj = toDateOrNull(minimumDate);
    const maxDateObj = toDateOrNull(maximumDate);
    if (
      (minDateObj && nextDate < minDateObj) ||
      (maxDateObj && nextDate > maxDateObj)
    ) {
      return;
    }
    const formatted = formatForApi(nextDate);
    onChange?.(formatted);
    setTextValue(formatForDisplay(nextDate));
  };

  const handleTextChange = (input) => {
    if (disabled) return;
    const masked = applyBrazilianMask(input);
    setTextValue(masked);

    if (!masked) {
      onChange?.("");
      return;
    }

    if (masked.length === 10) {
      const parsed = parseBrazilianDate(masked);
      if (parsed) {
        handleConfirm(parsed);
      }
    }
  };

  const openWebPicker = (current) => {
    if (typeof document === "undefined") return;

    const tempInput = document.createElement("input");
    tempInput.type = "date";
    tempInput.style.position = "absolute";
    tempInput.style.opacity = "0";
    tempInput.style.pointerEvents = "none";
    tempInput.style.width = "0";
    tempInput.style.height = "0";

    const minDate = toDateOrNull(minimumDate);
    const maxDate = toDateOrNull(maximumDate);

    tempInput.value = formatForApi(current);
    if (minDate) {
      tempInput.min = formatForApi(minDate);
    }
    if (maxDate) {
      tempInput.max = formatForApi(maxDate);
    }

    const cleanup = () => {
      if (tempInput.parentNode) {
        tempInput.parentNode.removeChild(tempInput);
      }
    };

    tempInput.onchange = (event) => {
      const nextValue = event?.target?.value;
      if (nextValue) {
        const nextDate = toDateOrNull(nextValue);
        if (nextDate) {
          handleConfirm(nextDate);
        }
      }
      cleanup();
    };

    tempInput.onblur = cleanup;

    document.body.appendChild(tempInput);
    tempInput.focus();
    tempInput.click();
  };

  const openPicker = () => {
    if (disabled) return;
    const current = toDateValue(value) || new Date();
    if (Platform.OS === "android") {
      DateTimePickerAndroid.open({
        value: current,
        onChange: (event, selectedDate) => {
          if (event.type === "set" && selectedDate) {
            handleConfirm(selectedDate);
          }
        },
        mode: "date",
        display: "calendar",
        minimumDate,
        maximumDate,
      });
    } else if (Platform.OS === "ios") {
      setIosTempDate(current);
      setIosVisible(true);
    } else {
      openWebPicker(current);
    }
  };

  return (
    <View style={[styles.container, containerStyle]}>
      <TextInput
        style={[styles.input, inputStyle, disabled && styles.disabledInput]}
        value={textValue}
        placeholder={placeholder}
        placeholderTextColor="#94A3B8"
        editable={!disabled}
        keyboardType="numeric"
        onChangeText={handleTextChange}
        maxLength={10}
      />
      <TouchableOpacity
        onPress={openPicker}
        activeOpacity={0.85}
        disabled={disabled}
        style={[styles.iconButton, disabled && styles.disabledIcon]}
      >
        <Text style={styles.iconText}>📅</Text>
      </TouchableOpacity>

      {Platform.OS === "ios" && iosVisible ? (
        <Modal transparent animationType="fade" visible onRequestClose={() => setIosVisible(false)}>
          <View style={styles.modalOverlay}>
            <View style={styles.modalContent}>
              <DateTimePicker
                mode="date"
                display="spinner"
                value={iosTempDate}
                onChange={(_, selectedDate) => {
                  if (selectedDate) {
                    setIosTempDate(selectedDate);
                  }
                }}
                minimumDate={minimumDate}
                maximumDate={maximumDate}
                style={styles.picker}
              />
              <View style={styles.modalActions}>
                <TouchableOpacity
                  style={[styles.modalButton, styles.modalCancel]}
                  onPress={() => setIosVisible(false)}
                >
                  <Text style={styles.modalCancelText}>Cancelar</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.modalButton, styles.modalConfirm]}
                  onPress={() => {
                    handleConfirm(iosTempDate);
                    setIosVisible(false);
                  }}
                >
                  <Text style={styles.modalConfirmText}>Confirmar</Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </Modal>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#E2E8F0",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#E2E8F0",
  },
  input: {
    flex: 1,
    paddingHorizontal: 14,
    paddingVertical: 10,
    color: "#0F172A",
  },
  disabledInput: {
    opacity: 0.6,
  },
  iconButton: {
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  iconText: {
    fontSize: 18,
  },
  disabledIcon: {
    opacity: 0.5,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.35)",
    justifyContent: "center",
    paddingHorizontal: 24,
  },
  modalContent: {
    backgroundColor: "#2563EB",
    borderRadius: 16,
    paddingVertical: 12,
    paddingHorizontal: 16,
  },
  picker: {
    height: 180,
  },
  modalActions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    paddingTop: 12,
  },
  modalButton: {
    paddingVertical: 8,
    paddingHorizontal: 12,
  },
  modalCancel: {},
  modalConfirm: {
    marginLeft: 12,
  },
  modalCancelText: {
    color: "#94A3B8",
    fontSize: 15,
  },
  modalConfirmText: {
    color: "#2563EB",
    fontSize: 15,
    fontWeight: "600",
  },
});
