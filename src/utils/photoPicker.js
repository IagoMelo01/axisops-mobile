import { Alert } from "react-native";
import * as ImagePicker from "expo-image-picker";
import * as ImageManipulator from "expo-image-manipulator";

export const PHOTO_SOURCE_CAMERA = "camera";
export const PHOTO_SOURCE_LIBRARY = "library";

const isLibrarySource = (source) => source === PHOTO_SOURCE_LIBRARY;

const getPickedUri = (result) => result?.assets?.[0]?.uri || result?.uri || null;

export const showPhotoSourceOptions = ({
  title = "Foto",
  message = "Escolha a origem da foto.",
  cameraLabel = "Tirar foto",
  libraryLabel = "Escolher da galeria",
  cancelLabel = "Cancelar",
  onSelect,
} = {}) => {
  Alert.alert(title, message, [
    { text: cameraLabel, onPress: () => onSelect?.(PHOTO_SOURCE_CAMERA) },
    { text: libraryLabel, onPress: () => onSelect?.(PHOTO_SOURCE_LIBRARY) },
    { text: cancelLabel, style: "cancel" },
  ]);
};

export const pickOptimizedPhoto = async ({
  source = PHOTO_SOURCE_CAMERA,
  resizeWidth = 800,
  compress = 0.6,
  cameraQuality = 1,
  libraryQuality = 1,
  cameraPermissionMessage = "Precisamos de acesso à câmera.",
  libraryPermissionMessage = "Precisamos de acesso à galeria.",
  missingPhotoMessage = "Não foi possível obter a foto.",
  optimizeWarning = "Falha ao otimizar imagem",
} = {}) => {
  const fromLibrary = isLibrarySource(source);
  let result;

  try {
    const permission = fromLibrary
      ? await ImagePicker.requestMediaLibraryPermissionsAsync()
      : await ImagePicker.requestCameraPermissionsAsync();

    if (permission.status !== "granted") {
      Alert.alert(
        "Permissão necessária",
        fromLibrary ? libraryPermissionMessage : cameraPermissionMessage
      );
      return null;
    }

    const pickerOptions = {
      mediaTypes: ["images"],
      quality: fromLibrary ? libraryQuality : cameraQuality,
    };
    result = fromLibrary
      ? await ImagePicker.launchImageLibraryAsync(pickerOptions)
      : await ImagePicker.launchCameraAsync(pickerOptions);
  } catch (error) {
    console.warn("Falha ao selecionar foto", error);
    Alert.alert("Erro", missingPhotoMessage);
    return null;
  }

  if (result.canceled) return null;

  const uri = getPickedUri(result);
  if (!uri) {
    Alert.alert("Erro", missingPhotoMessage);
    return null;
  }

  try {
    const manipulated = await ImageManipulator.manipulateAsync(
      uri,
      [{ resize: { width: resizeWidth } }],
      { compress, format: ImageManipulator.SaveFormat.JPEG }
    );
    return manipulated.uri;
  } catch (error) {
    console.warn(optimizeWarning, error);
    return uri;
  }
};
