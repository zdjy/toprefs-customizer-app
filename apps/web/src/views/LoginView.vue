<script setup lang="ts">
import { watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import LoginForm from './mall/LoginForm.vue'
import LoginSurface from './mall/LoginSurface.vue'
import { useMallSession } from './mall/useMallSession'

const router = useRouter()
const route = useRoute()
const account = useMallSession()
watch([account.name, account.busy], ([name, busy]) => {
  if (name && !busy) void router.replace(route.query.returnTo === '/my-designs' ? '/my-designs' : '/products')
})
</script>
<template>
  <main>
    <LoginSurface><LoginForm :account="account" /></LoginSurface>
  </main>
</template>
