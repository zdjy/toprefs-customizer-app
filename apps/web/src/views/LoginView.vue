<script setup lang="ts">
import { watch } from 'vue'
import { useRouter } from 'vue-router'
import LoginForm from './mall/LoginForm.vue'
import LoginSurface from './mall/LoginSurface.vue'
import { useMallSession } from './mall/useMallSession'

const router = useRouter()
const account = useMallSession()
watch(account.name, name => {
  if (name) void router.replace('/products')
})
</script>
<template>
  <main>
    <LoginSurface><LoginForm :account="account" /></LoginSurface>
  </main>
</template>
