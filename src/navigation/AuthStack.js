// src/navigation/AuthStack.js
import React, { useContext } from "react";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import { AuthContext } from "../contexts/AuthContext";
import { EntityContext } from "../contexts/EntityContext";

import LoginScreen from "../screens/LoginScreen";
import VerifyEmailScreen from "../screens/VerifyEmailScreen";
import ForgotPasswordScreen from "../screens/ForgotPasswordScreen";
import DashboardScreen from "../screens/DashboardScreen";
import ChecklistListScreen from "../screens/ChecklistListScreen";
import SelectVehicleScreen from "../screens/SelectVehicleScreen";
import ChecklistQuestionsScreen from "../screens/ChecklistQuestionsScreen";
import RDAEntry from "../screens/RDAEntry";
import RDAListScreen from "../screens/RDAListScreen";
import RDAStartScreen from "../screens/RDAStartScreen";
import RDAOpenScreen from "../screens/RDAOpenScreen";
import RDADetailsScreen from "../screens/RDADetailsScreen";
import AdminPanelScreen from "../screens/AdminPanelScreen";
import ManageUsersScreen from "../screens/ManageUsersScreen";
import ManageCitiesScreen from "../screens/ManageCitiesScreen";
import ManageContractsScreen from "../screens/ManageContractsScreen";
import ManageChecklistsScreen from "../screens/ManageChecklistsScreen";
import ManageVehiclesScreen from "../screens/ManageVehiclesScreen";
import ManageCompaniesScreen from "../screens/ManageCompaniesScreen";
import ManageEntitiesScreen from "../screens/ManageEntitiesScreen";
import ExpenseScreen from "../screens/ExpenseScreen";
import FuelScreen from "../screens/FuelScreen";
import ProfileScreen from "../screens/ProfileScreen";

const Stack = createNativeStackNavigator();

export default function AuthStack() {
  const { user, loading } = useContext(AuthContext);
  const { isSuperAdmin } = useContext(EntityContext);
  if (loading) return null;

  return (
    <Stack.Navigator screenOptions={{ headerShown: false }}>
      {!user ? (
        <>
          <Stack.Screen name="Login" component={LoginScreen} />
          {/* AQUI: VerifyEmail disponível quando NÃO logado */}
          <Stack.Screen
            name="ForgotPassword"
            component={ForgotPasswordScreen}
          />
          <Stack.Screen
            name="VerifyEmail"
            component={VerifyEmailScreen}
            // options={{ title: "Verificação de e‑mail", headerShown: true }} // se quiser header, remova o headerShown: false
          />
        </>
      ) : (
        <>
          <Stack.Screen name="Dashboard" component={DashboardScreen} />
          {/* RDA */}
          <Stack.Screen
            name="RDAEntry"
            component={RDAEntry}
            options={{ headerShown: false }}
          />
          <Stack.Screen
            name="RDAList"
            component={RDAListScreen}
            options={{ title: "RDAs" }}
          />
          <Stack.Screen
            name="RDAStart"
            component={RDAStartScreen}
            options={{ title: "Iniciar RDA" }}
          />
          <Stack.Screen
            name="RDAOpen"
            component={RDAOpenScreen}
            options={{ title: "RDA em aberto" }}
          />
          <Stack.Screen name="RDADetails" component={RDADetailsScreen} />

          {/* já existentes... */}
          <Stack.Screen name="ChecklistList" component={ChecklistListScreen} />
          <Stack.Screen name="SelectVehicle" component={SelectVehicleScreen} />
          <Stack.Screen
            name="ChecklistQuestions"
            component={ChecklistQuestionsScreen}
          />
          <Stack.Screen name="AdminPanel" component={AdminPanelScreen} />
          <Stack.Screen
            name="ManageUsers"
            component={ManageUsersScreen}
            options={{ headerShown: true, title: "Gerenciar usuários" }}
          />
          <Stack.Screen
            name="ManageChecklists"
            component={ManageChecklistsScreen}
            options={{ headerShown: true, title: "Gerenciar checklists" }}
          />
          <Stack.Screen
            name="ManageVehicles"
            component={ManageVehiclesScreen}
            options={{ headerShown: true, title: "Gerenciar veículos" }}
          />
          {isSuperAdmin && (
            <>
              <Stack.Screen
                name="ManageCities"
                component={ManageCitiesScreen}
                options={{ headerShown: true, title: "Gerenciar cidades" }}
              />
              <Stack.Screen
                name="ManageContracts"
                component={ManageContractsScreen}
                options={{ headerShown: true, title: "Gerenciar contratos" }}
              />
              <Stack.Screen
                name="ManageCompanies"
                component={ManageCompaniesScreen}
                options={{ headerShown: true, title: "Gerenciar empresas" }}
              />
              <Stack.Screen
                name="ManageEntities"
                component={ManageEntitiesScreen}
                options={{ headerShown: true, title: "Gerenciar entidades" }}
              />
            </>
          )}
          <Stack.Screen name="Expense" component={ExpenseScreen} />
          <Stack.Screen name="Fuel" component={FuelScreen} />
          <Stack.Screen
            name="Profile"
            component={ProfileScreen}
            options={{ headerShown: true, title: "Perfil" }}
          />
        </>
      )}
    </Stack.Navigator>
  );
}
